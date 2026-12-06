import asyncio
import json
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from services import events
from services import micro_agent as micro
from services.micro_parts import dump_parts, load_parts


@pytest.mark.parametrize("kind", ["image", "video"])
@pytest.mark.parametrize("negative", ["blur, artifacts", "", None])
def test_generation_events_snapshot_and_client(kind, negative):
    calls = []

    class Client:
        model_image = "image"
        model_video = "video"
        on_status = None

        def generate_image(self, prompt, ref_path=None, params=None):
            calls.append(params)
            return "/tmp/image.png"

        def generate_video(self, prompt, ref_video_path=None, params=None):
            calls.append(params)
            return "/tmp/video.mp4"

    async def run():
        queue, parts = asyncio.Queue(), []
        with patch.object(micro, "_media_url", return_value="/media/result"):
            await micro._do_generation(
                queue,
                dt=Client(),
                kind=kind,
                prompt="scene",
                negative_prompt=negative,
                width=512,
                height=768,
                seconds=3,
                ref=None,
                tid="t1",
                lang="en",
                parts=parts,
                last_media={},
                generation_options={"seed": 0},
            )
        event, data = await queue.get()
        assert event == events.TOOL
        assert data["negative_prompt"] == negative
        assert data["generation_options"] == {"seed": 0}
        assert data["width"] == 512
        restored = load_parts(dump_parts(parts))[0]
        assert restored["negative_prompt"] == negative
        assert restored["status"] == "ok"

    asyncio.run(run())
    if negative is None:
        assert "negative_prompt" not in calls[0]
    else:
        assert calls[0]["negative_prompt"] == negative


def test_chat_instructions_use_effective_client_models(monkeypatch):
    captured = {}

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

    monkeypatch.setattr(micro, "_MsgPersister", Persister)
    monkeypatch.setattr(
        micro,
        "dt_client",
        lambda *args: SimpleNamespace(
            model_image="Qwen-Image-2.1-work-override", model_video="video-work-override"
        ),
    )
    monkeypatch.setattr(
        micro,
        "caps",
        lambda *args: SimpleNamespace(can_image=True, can_video=True, ref_image=False, ref_video=False),
    )
    monkeypatch.setattr(micro, "prompt_language", lambda *args: "en")
    monkeypatch.setattr(micro, "build_model", lambda *args: object())
    monkeypatch.setattr(micro, "Agent", FakeAgent)
    monkeypatch.setattr(micro, "user_prompt", lambda *args: "hello")
    monkeypatch.setattr(micro, "to_message_history", lambda *args: [])
    asyncio.run(
        micro.run_micro_chat(
            asyncio.Queue(),
            db=None,
            session=SimpleNamespace(id="s"),
            work=SimpleNamespace(),
            llm_cfg=object(),
            dt_cfg=SimpleNamespace(model_image="config-default"),
            img_paths=[],
            user_message="hello",
            history=[],
            assistant_idx=1,
        )
    )
    instructions = captured["instructions"]
    assert "Qwen-Image-2.1-work-override" in instructions
    assert "video-work-override" in instructions
    assert "config-default" not in instructions
    assert "negative_prompt" in instructions
    assert "Qwen-Image 2.1" in instructions


def test_old_snapshots_are_compatible():
    for raw in (
        json.dumps([{"type": "tool", "prompt": "old"}]),
        json.dumps({"v": 1, "blocks": [{"type": "tool", "prompt": "old"}]}),
    ):
        block = load_parts(raw)[0]
        assert block["negative_prompt"] is None
        assert block["generation_options"] == {}


@pytest.mark.parametrize("negative", ["avoid blur", "", None])
def test_regenerate_reuses_negative_snapshot(monkeypatch, negative):
    seen = {}

    class Persister:
        def __init__(self, *args):
            self.final = False

        def save(self, *args):
            pass

    async def generation(out, **kwargs):
        seen.update(kwargs)
        kwargs["last_media"]["url"] = "/media/result"

    monkeypatch.setattr(micro, "_MsgPersister", Persister)
    monkeypatch.setattr(micro, "dt_client", lambda *args: SimpleNamespace())
    monkeypatch.setattr(micro, "caps", lambda *args: SimpleNamespace(can_image=True, can_video=True))
    monkeypatch.setattr(micro, "latest_session_media_path", lambda *args: None)
    monkeypatch.setattr(micro, "_do_generation", generation)
    asyncio.run(
        micro.run_regenerate(
            asyncio.Queue(),
            db=None,
            session=SimpleNamespace(id="s"),
            work=SimpleNamespace(),
            dt_cfg=None,
            assistant_id=1,
            kind="image",
            prompt="scene",
            negative_prompt=negative,
            generation_options={"seed": 0},
        )
    )
    assert seen["negative_prompt"] == negative
    assert seen["generation_options"] == {"seed": 0}
