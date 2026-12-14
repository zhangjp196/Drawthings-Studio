"""小说线（/api/novels）测试：流水线编排（mock LLM 边界）+ API 行为（TestClient 内存库）。

流水线部分锁住「季大纲 → 分章 → 逐章正文 → 导出」的编排与落库；
API 部分锁住项目生命周期 / 入参校验 / 季守卫 / 同步步骤 / 任务提交（不真跑后台协程）。
"""

import asyncio
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import main
import models  # noqa: F401
from config_store import ConfigStore
from db import Base, get_db
from models import Chapter, Project, ProjectJob
from services.agent import SeasonArcOut
from services.pipeline_novel import NovelPipeline, _NovelChapterOut


@pytest.fixture()
def env(tmp_path):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    s = sessionmaker(bind=engine, autoflush=False, autocommit=False)()
    cs = ConfigStore(s)
    llm = cs.create_llm("m", "http://127.0.0.1:1/v1", "k", "model-x")
    try:
        yield NovelPipeline(tmp_path), s, llm
    finally:
        s.close()


class _SeqAgent:
    """替代 pydantic_ai agent：async 上下文管理器；run() 依次返回 outputs 里的值。"""

    def __init__(self, outputs):
        self._outputs = list(outputs) if isinstance(outputs, (list, tuple)) else [outputs]
        self.calls = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def run(self, *a, **k):
        self.calls.append(a)
        out = self._outputs.pop(0) if len(self._outputs) > 1 else self._outputs[0]
        return SimpleNamespace(output=out)


def _patch_llm(monkeypatch, agent):
    import services.pipeline_novel as mod

    monkeypatch.setattr(mod, "make_agent", lambda *a, **k: agent)
    monkeypatch.setattr(mod, "build_model", lambda *a, **k: object())


def _make_project(pipeline, db, llm):
    project = pipeline.create(db, "测试小说", llm.id)
    season = pipeline.ensure_first_season(db, project)
    return project, season


def test_full_flow(env, monkeypatch):
    """季大纲（含 beats）→ 分章（2 章）→ 逐章正文 → 导出 TXT 文本。"""
    pipeline, db, llm = env
    project, season = _make_project(pipeline, db, llm)
    assert project.kind == "novel"
    assert project.drawthings_config_id is None  # 小说不使用 DrawThings

    # 1) 季大纲
    agent = _SeqAgent(
        SeasonArcOut(title="新标题", arc="开端A。发展B。高潮C。结局D。", beats=["节点一", "节点二"])
    )
    _patch_llm(monkeypatch, agent)
    asyncio.run(pipeline.step_season_arc(db, project, season, "zh"))
    db.refresh(season)
    assert "关键剧情节点" in season.arc
    assert "节点一" in season.arc
    assert project.title == "新标题"  # 未命名（=title=origin）时采用模型建议

    # 2) 分章：章数=2（min=max 短路 LLM）+ 每章一次规划请求
    season.count_min, season.count_max = 2, 2
    plan_agent = _SeqAgent([_NovelChapterOut(title=f"第{i}章", summary=f"摘要{i}") for i in (1, 2)])
    _patch_llm(monkeypatch, plan_agent)
    asyncio.run(pipeline.step_chapters(db, project, season, "zh", count_min=2, count_max=2))
    db.refresh(project)
    assert project.status == "chaptered"
    chapters = pipeline._season_chapters(db, project, season)
    assert [c.index for c in chapters] == [0, 1]
    assert [c.title for c in chapters] == ["第1章", "第2章"]
    assert all(not (c.content or "") for c in chapters)  # 正文留空待生成

    # 3) 逐章正文（str 输出 → Chapter.content）
    gen_agent = _SeqAgent(["正文一。", "正文二。"])
    _patch_llm(monkeypatch, gen_agent)
    asyncio.run(pipeline.step_generate(db, project, season, "zh"))
    db.refresh(chapters[0])
    db.refresh(chapters[1])
    assert chapters[0].content == "正文一。" and chapters[1].content == "正文二。"
    assert chapters[0].status == "done" and chapters[1].status == "done"

    # 4) 导出：标题 + 季 + 章 + 正文
    text = pipeline.export_text(db, project)
    assert "# 新标题" in text
    assert "第1季" in text
    assert "第1章 第1章" in text
    assert "正文一。" in text and "正文二。" in text

    # 5) 重跑 generate（indices=None）跳过已有正文的章：不再调用 LLM
    calls_before = len(gen_agent.calls)
    asyncio.run(pipeline.step_generate(db, project, season, "zh"))
    assert len(gen_agent.calls) == calls_before


def test_season_crud_and_reindex(env):
    """加季/删季：季号重排 + 章节扁平序号重排（0..N-1 连续）。"""
    pipeline, db, llm = env
    project, s1 = _make_project(pipeline, db, llm)
    # 手工给第一季两章
    for i in range(2):
        db.add(Chapter(project_id=project.id, season_id=s1.id, index=i, title=f"c{i}", summary=""))
    db.commit()

    s2 = pipeline.add_season(db, project)
    assert s2.number == 2
    db.add(Chapter(project_id=project.id, season_id=s2.id, index=2, title="x", summary=""))
    db.commit()
    flat = db.query(Chapter).filter(Chapter.project_id == project.id).order_by(Chapter.index).all()
    assert [c.index for c in flat] == [0, 1, 2]

    # 删除第一季：第二季章重排为 0
    pipeline.delete_season(db, project, s1.id)
    seasons = pipeline._load_seasons(db, project)
    assert [s.number for s in seasons] == [1]
    flat = db.query(Chapter).filter(Chapter.project_id == project.id).order_by(Chapter.index).all()
    assert [c.index for c in flat] == [0]
    assert flat[0].season_id == s2.id


def test_require_arc_guard(env):
    """无大纲即抛错：分章 / 正文不得凭空编剧情。"""
    pipeline, db, llm = env
    project, season = _make_project(pipeline, db, llm)
    with pytest.raises(RuntimeError):
        asyncio.run(pipeline.step_chapters(db, project, season, "zh", count_min=1, count_max=1))
    with pytest.raises(RuntimeError):
        asyncio.run(pipeline.step_generate(db, project, season, "zh"))


# ---------------- API（TestClient + 内存库，无 LLM） ----------------


@pytest.fixture()
def api_env():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    s = sessionmaker(bind=engine, autoflush=False, autocommit=False)()
    main.app.dependency_overrides[get_db] = lambda: s
    cs = ConfigStore(s)
    llm = cs.create_llm("m", "http://127.0.0.1:1/v1", "k", "model-x")
    try:
        yield TestClient(main.app), s, llm
    finally:
        main.app.dependency_overrides.clear()
        s.close()


BASE = "/api/novels"


def test_api_lifecycle(api_env):
    client, s, llm = api_env
    r = client.post(BASE, json={"name": "小说项目", "llm_config_id": llm.id})
    assert r.status_code == 200
    pid = r.json()["id"]

    assert pid in client.get(BASE).text  # 列表可见
    detail = client.get(f"{BASE}/{pid}").json()
    assert detail["project"]["kind"] == "novel"
    assert len(detail["seasons"]) == 1  # 自动建第一季
    assert detail["project"]["llm_name"] == "m"

    assert client.post(f"{BASE}/{pid}/rename", json={"name": "改名"}).status_code == 200
    assert client.get(f"{BASE}/{pid}").json()["project"]["title"] == "改名"

    assert client.post(f"{BASE}/{pid}/delete").status_code == 200
    assert client.get(f"{BASE}/{pid}").status_code == 404


def test_api_create_validation(api_env):
    client, s, llm = api_env
    assert client.post(BASE, json={"name": "", "llm_config_id": llm.id}).status_code == 400
    assert client.post(BASE, json={"name": "x", "llm_config_id": "nope"}).status_code == 400


def test_api_cross_namespace_guard(api_env):
    """漫画项目 id 打小说路由 → 404（kind 校验）；反向同理。"""
    client, s, llm = api_env
    pid = client.post(BASE, json={"name": "n", "llm_config_id": llm.id}).json()["id"]
    assert client.get(f"/api/comics/{pid}").status_code == 404
    # 不存在的 id 同样 404
    assert client.get(f"{BASE}/nope").status_code == 404


def test_api_season_crud(api_env):
    client, s, llm = api_env
    pid = client.post(BASE, json={"name": "n", "llm_config_id": llm.id}).json()["id"]
    sid = client.get(f"{BASE}/{pid}").json()["seasons"][0]["id"]

    # 保存季：大纲 + 章数（章节仅能编辑已有章，新建走 chapters 步骤）
    r = client.patch(
        f"{BASE}/{pid}/seasons/{sid}",
        json={"title": "季一", "arc": "大纲内容", "count_min": 2, "count_max": 4},
    )
    assert r.status_code == 200
    detail = client.get(f"{BASE}/{pid}").json()
    assert detail["seasons"][0]["title"] == "季一"
    assert detail["seasons"][0]["count_min"] == 2 and detail["seasons"][0]["count_max"] == 4

    # 新增第二季 → 删除 → 季号重排
    sid2 = client.post(f"{BASE}/{pid}/seasons", json={"title": "季二"}).json()["id"]
    assert client.delete(f"{BASE}/{pid}/seasons/{sid2}").status_code == 200
    assert len(client.get(f"{BASE}/{pid}").json()["seasons"]) == 1


def test_api_action_sync_steps(api_env, monkeypatch):
    """同步 action：season_arc / chapters（mock LLM）；未知步骤 400。"""
    client, s, llm = api_env
    pid = client.post(BASE, json={"name": "n", "llm_config_id": llm.id}).json()["id"]
    sid = client.get(f"{BASE}/{pid}").json()["seasons"][0]["id"]

    assert client.post(f"{BASE}/{pid}/action", json={"step": "bogus", "season_id": sid}).status_code == 400
    assert client.post(f"{BASE}/{pid}/action", json={"step": "season_arc"}).status_code == 400  # 缺 season_id

    # season_arc：mock 输出落库
    agent = _SeqAgent(SeasonArcOut(title="t", arc="开端。发展。高潮。结局。", beats=["a", "b"]))
    _patch_llm(monkeypatch, agent)
    assert (
        client.post(f"{BASE}/{pid}/action", json={"step": "season_arc", "season_id": sid}).status_code == 200
    )
    assert "关键剧情节点" in client.get(f"{BASE}/{pid}").json()["seasons"][0]["arc"]

    # chapters：min=max 短路章数 LLM，逐章规划 2 章
    plan_agent = _SeqAgent([_NovelChapterOut(title=f"第{i}章", summary="s") for i in (1, 2)])
    _patch_llm(monkeypatch, plan_agent)
    assert (
        client.post(
            f"{BASE}/{pid}/action",
            json={"step": "chapters", "season_id": sid, "count_min": 2, "count_max": 2},
        ).status_code
        == 200
    )
    chapters = client.get(f"{BASE}/{pid}").json()["chapters"]
    assert [c["title"] for c in chapters] == ["第1章", "第2章"]
    assert s.get(Project, pid).status == "chaptered"

    # 章节手改：PATCH chapters 对账已有章（标题/摘要/正文）
    assert (
        client.patch(
            f"{BASE}/{pid}/seasons/{sid}",
            json={
                "chapters": [
                    {"title": "改1", "summary": "x", "content": "正文一"},
                    {"title": "改2", "summary": "y"},
                ]
            },
        ).status_code
        == 200
    )
    chapters = client.get(f"{BASE}/{pid}").json()["chapters"]
    assert [c["title"] for c in chapters] == ["改1", "改2"]
    assert chapters[0]["content"] == "正文一"


def test_api_tasks_submit_only(api_env, monkeypatch):
    """任务提交：返回 job_id + 落库 running；spawn 被替换为捕获（不真跑后台协程）。"""
    import services.api_novel as mod

    client, s, llm = api_env
    pid = client.post(BASE, json={"name": "n", "llm_config_id": llm.id}).json()["id"]
    sid = client.get(f"{BASE}/{pid}").json()["seasons"][0]["id"]

    assert client.post(f"{BASE}/{pid}/tasks", json={"step": "bogus", "season_id": sid}).status_code == 400

    captured = []

    def fake_spawn(job_id, coro):
        captured.append((job_id, coro))
        coro.close()  # 不执行，避免触碰真实 SessionLocal
        return SimpleNamespace()

    monkeypatch.setattr(mod.task_manager, "spawn", fake_spawn)
    r = client.post(f"{BASE}/{pid}/tasks", json={"step": "generate", "season_id": sid})
    assert r.status_code == 200
    job_id = r.json()["job_id"]
    job = s.get(ProjectJob, job_id)
    assert job is not None and job.status == "running" and job.kind == "generate"
    assert captured and captured[0][0] == job_id


def test_api_chapter_position(api_env):
    """画布坐标持久化：POST position 写 x/y，详情视图同步返回；越界 404。"""
    client, s, llm = api_env
    pid = client.post(BASE, json={"name": "canvas", "llm_config_id": llm.id}).json()["id"]
    s.add(Chapter(project_id=pid, index=0, title="第一章"))
    s.commit()
    r = client.post(f"{BASE}/{pid}/chapters/0/position", json={"x": 120, "y": 80})
    assert r.status_code == 200 and r.json()["ok"]
    ch = client.get(f"{BASE}/{pid}").json()["chapters"][0]
    assert ch["x"] == 120 and ch["y"] == 80
    assert client.post(f"{BASE}/{pid}/chapters/9/position", json={"x": 1}).status_code == 404


def test_api_list_sort_name_words(api_env):
    """列表排序：name 标题升序 / words 章节字数降序（左栏检索对齐设计 04）。"""
    client, s, llm = api_env
    pid1 = client.post(BASE, json={"name": "aaa", "llm_config_id": llm.id}).json()["id"]
    pid2 = client.post(BASE, json={"name": "zzz", "llm_config_id": llm.id}).json()["id"]
    s.add(Chapter(project_id=pid1, index=0, content="长文" * 200))
    s.commit()
    names = [p["id"] for p in client.get(f"{BASE}?sort=name").json()["projects"]]
    assert names == [pid1, pid2]
    words = [p["id"] for p in client.get(f"{BASE}?sort=words").json()["projects"]]
    assert words[0] == pid1


def test_api_ideas_and_bible(api_env):
    """灵感便签 / 设定集 CRUD：创建-定位-改-查-删，详情视图回传 ideas/bible。"""
    client, s, llm = api_env
    pid = client.post(BASE, json={"name": "设定", "llm_config_id": llm.id}).json()["id"]
    idea = client.post(f"{BASE}/{pid}/ideas", json={"text": "反转", "x": 10, "y": 20}).json()
    assert idea["ok"] and idea["id"]
    assert [i["id"] for i in client.get(f"{BASE}/{pid}/ideas").json()["ideas"]] == [idea["id"]]
    pos = client.post(f"{BASE}/{pid}/ideas/{idea['id']}/position", json={"x": 30, "y": 40}).json()
    assert pos["x"] == 30 and pos["y"] == 40
    upd = client.post(f"{BASE}/{pid}/ideas/{idea['id']}", json={"text": "反转后"}).json()
    assert upd["ok"] and upd["text"] == "反转后"
    assert client.post(f"{BASE}/{pid}/ideas/{idea['id']}", json={"text": " "}).status_code == 400
    assert client.post(f"{BASE}/{pid}/ideas/999999", json={"text": "x"}).status_code == 404
    entry = client.post(f"{BASE}/{pid}/bible", json={"kind": "人物", "name": "阿零", "note": "主角"}).json()
    assert entry["ok"] and entry["id"]
    upd = client.post(f"{BASE}/{pid}/bible/{entry['id']}", json={"note": "改后"}).json()
    assert upd["note"] == "改后"
    assert [b["id"] for b in client.get(f"{BASE}/{pid}/bible").json()["bible"]] == [entry["id"]]
    detail = client.get(f"{BASE}/{pid}").json()
    assert detail["ideas"][0]["id"] == idea["id"]
    assert detail["ideas"][0]["text"] == "反转后"
    assert detail["bible"][0]["name"] == "阿零"
    assert client.delete(f"{BASE}/{pid}/ideas/{idea['id']}").json()["ok"]
    assert client.delete(f"{BASE}/{pid}/bible/{entry['id']}").json()["ok"]
    assert client.get(f"{BASE}/{pid}/ideas").json()["ideas"] == []
    assert client.post(f"{BASE}/{pid}/ideas", json={"text": " "}).status_code == 400
    assert client.post(f"{BASE}/{pid}/bible", json={"name": ""}).status_code == 400


def test_chapter_versions(api_env):
    """章节版本历史：季编辑写快照，列表新→旧，恢复回退正文。"""
    from models import Chapter

    client, s, llm = api_env
    pid = client.post(BASE, json={"name": "版本", "llm_config_id": llm.id}).json()["id"]
    season_id = client.get(f"{BASE}/{pid}").json()["seasons"][0]["id"]
    s.add(Chapter(project_id=pid, season_id=season_id, index=0, title="t", summary="", content="c1"))
    s.commit()
    for text in ("c2", "c3"):
        r = client.patch(
            f"{BASE}/{pid}/seasons/{season_id}",
            json={"chapters": [{"title": "t", "summary": "", "content": text}]},
        )
        assert r.status_code == 200
    versions = client.get(f"{BASE}/{pid}/chapters/0/versions").json()["versions"]
    assert [v["text"] for v in versions] == ["c3", "c2"]
    first = client.post(f"{BASE}/{pid}/chapters/0/versions/{versions[-1]['id']}/restore").json()
    assert first["ok"]
    assert client.get(f"{BASE}/{pid}").json()["chapters"][0]["content"] == "c2"
    assert client.post(f"{BASE}/{pid}/chapters/0/versions/999999/restore").status_code == 404
