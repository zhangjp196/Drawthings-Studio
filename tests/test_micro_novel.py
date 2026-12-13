"""微创作「小说」作品类型：类型归一化 / 小说提示词 / 无生成工具 / 重跑拦截 / 列表筛选 / 文本导出组装。"""

import asyncio
from types import SimpleNamespace

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from models import Base, MicroMessage, MicroSession, MicroWork
from services import events as E
from services import micro_agent as micro
from services.api_micro import _work_paged, _work_text_blocks
from services.micro_parts import dump_parts


def _session():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    return Session(engine)


def test_work_kind_normalization():
    assert micro.WORK_KINDS == ("visual", "novel")
    assert micro.norm_work_kind("novel") == "novel"
    assert micro.norm_work_kind(" NOVEL ") == "novel"
    assert micro.norm_work_kind("visual") == "visual"
    assert micro.norm_work_kind(None) == "visual"
    assert micro.norm_work_kind("") == "visual"
    assert micro.norm_work_kind("comic") == "visual"  # 未知类型一律回退 visual
    assert micro.is_novel_work(SimpleNamespace(work_kind="novel"))
    assert not micro.is_novel_work(SimpleNamespace(work_kind="visual"))
    assert not micro.is_novel_work(SimpleNamespace(work_kind=None))  # 旧数据无字段 = visual
    assert not micro.is_novel_work(SimpleNamespace())


def test_build_instructions_novel_ignores_generation_caps():
    # 小说：即使能力全开也返回小说提示词（纯文字，不引导调用生成工具）
    assert (
        micro.build_instructions(True, True, None, False, False, lang="zh", work_kind="novel")
        == micro.MC_SYSTEM_NOVEL
    )
    # 视觉分支不受影响（默认 visual）
    visual = micro.build_instructions(True, True, None, False, False, lang="zh")
    assert visual != micro.MC_SYSTEM_NOVEL
    assert "generate_image" in visual


def test_run_micro_chat_novel_registers_no_tools(monkeypatch):
    captured: dict = {}

    class FakeResult:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def stream_text(self, **kwargs):
            yield "done"

        async def get_output(self):
            return "done"

    class FakeAgent:
        def __init__(self, model, instructions):
            captured["instructions"] = instructions

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        def tool(self, function):
            captured.setdefault("tools", []).append(function)
            return function

        def run_stream(self, *args, **kwargs):
            return FakeResult()

    class Persister:
        def __init__(self, *args):
            self.final = False

        def save(self, *args, **kwargs):
            pass

        def discard_if_empty(self):
            pass

    def _no_dt(*args):
        raise AssertionError("novel work must not build a DrawThings client")

    monkeypatch.setattr(micro, "_MsgPersister", Persister)
    monkeypatch.setattr(micro, "dt_client", _no_dt)
    monkeypatch.setattr(
        micro,
        "caps",
        lambda dt, cfg, work: SimpleNamespace(
            can_image=bool(dt), can_video=bool(dt), ref_image=False, ref_video=False
        ),
    )
    monkeypatch.setattr(micro, "prompt_language", lambda *args: "zh")
    monkeypatch.setattr(micro, "build_model", lambda *args: object())
    monkeypatch.setattr(micro, "Agent", FakeAgent)
    monkeypatch.setattr(micro, "user_prompt", lambda *args: "写一个开头")
    monkeypatch.setattr(micro, "to_message_history", lambda *args: [])
    asyncio.run(
        micro.run_micro_chat(
            asyncio.Queue(),
            db=None,
            session=SimpleNamespace(id="s"),
            work=SimpleNamespace(work_kind="novel"),
            llm_cfg=object(),
            dt_cfg=None,
            img_paths=[],
            user_message="写一个开头",
            history=[],
            assistant_idx=1,
        )
    )
    assert captured["instructions"] == micro.MC_SYSTEM_NOVEL
    assert not captured.get("tools")  # 生成工具一个都不注册


def test_run_regenerate_rejects_novel(monkeypatch):
    class Persister:
        def __init__(self, *args):
            self.final = False

        def save(self, *args):
            pass

    monkeypatch.setattr(micro, "_MsgPersister", Persister)

    async def run():
        queue = asyncio.Queue()
        await micro.run_regenerate(
            queue,
            db=None,
            session=SimpleNamespace(id="s"),
            work=SimpleNamespace(work_kind="novel"),
            dt_cfg=None,
            assistant_id=1,
            kind="image",
            prompt="scene",
        )
        events = []
        while not queue.empty():
            events.append(await queue.get())
        return events

    events = asyncio.run(run())
    names = [name for name, _ in events]
    assert names == [E.ERROR, E.DONE, E.EOF]  # 拦截后照常收尾
    assert "小说" in events[0][1]["message"]


def test_work_paged_filters_novel_gen_chat():
    with _session() as db:
        db.add_all(
            [
                MicroWork(
                    id="w1", title="小说", llm_config_id="l", work_kind="novel", drawthings_config_id="d"
                ),
                MicroWork(
                    id="w2", title="视觉生成", llm_config_id="l", work_kind="visual", drawthings_config_id="d"
                ),
                MicroWork(
                    id="w3", title="纯对话", llm_config_id="l", work_kind="visual", drawthings_config_id=""
                ),
                MicroWork(
                    id="w4", title="旧数据", llm_config_id="l", work_kind=None, drawthings_config_id="d"
                ),
            ]
        )
        db.commit()

        def ids(kind: str) -> set[str]:
            _, _, rows = _work_paged(db, 1, 50, "", kind)
            return {w.id for w in rows}

        assert ids("novel") == {"w1"}
        assert ids("gen") == {"w2", "w4"}  # 旧数据（NULL）按 visual 处理
        assert ids("chat") == {"w3"}
        assert ids("") == {"w1", "w2", "w3", "w4"}


def test_work_text_blocks_orders_sessions_and_text_only():
    with _session() as db:
        work = MicroWork(id="w1", title="t", llm_config_id="l", work_kind="novel")
        db.add_all(
            [
                work,
                MicroSession(id="s1", micro_id="w1", title="第一章", created_at="2026-01-02"),
                MicroSession(id="s2", micro_id="w1", title="第二章", created_at="2026-01-01"),
            ]
        )
        db.add_all(
            [
                MicroMessage(session_id="s1", index=0, role="user", content="写正文"),
                MicroMessage(
                    session_id="s1",
                    index=1,
                    role="assistant",
                    content="",
                    parts=dump_parts(
                        [
                            {"type": "text", "text": "A1"},
                            {"type": "text", "text": "A2"},
                            {"type": "tool", "prompt": "x"},
                        ]
                    ),
                ),
                MicroMessage(session_id="s2", index=0, role="assistant", content="旧数据正文"),
            ]
        )
        db.commit()
        blocks = _work_text_blocks(db, work)
        # 会话按 created_at 升序；只取助手文本块（tool 块跳过）；旧数据回退 content
        assert blocks == [("第二章", "旧数据正文"), ("第一章", "A1\nA2")]
