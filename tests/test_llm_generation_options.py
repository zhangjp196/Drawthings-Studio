import asyncio
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from services.micro_agent import _do_generation
from services.micro_parts import dump_parts, load_parts


@pytest.mark.parametrize("kind", ["image", "video"])
def test_micro_options_reach_client_and_survive_snapshot(kind):
    calls = []

    class Client:
        model_image = "image-model"
        model_video = "video-model"
        on_status = None

        def generate_image(self, prompt, ref_path=None, params=None):
            calls.append((prompt, ref_path, params))
            return "/tmp/example.png"

        def generate_video(self, prompt, ref_video_path=None, params=None):
            calls.append((prompt, ref_video_path, params))
            return "/tmp/example.mp4"

    options = {"seed": 0, "guidance": 0.0, "strength": 0.0, "sampler": "EulerA"}
    parts = []

    async def run():
        with patch("services.micro_agent._media_url", return_value="/media/example"):
            await _do_generation(
                asyncio.Queue(),
                dt=Client(),
                kind=kind,
                prompt="test",
                width=512,
                height=768,
                seconds=3,
                ref=None,
                tid="t1",
                lang="zh",
                parts=parts,
                last_media={},
                generation_options=options,
            )

    asyncio.run(run())
    assert all(calls[0][2][k] == v for k, v in options.items())
    assert calls[0][2]["width"] == 512
    assert ("seconds" in calls[0][2]) == (kind == "video")
    assert load_parts(dump_parts(parts))[0]["generation_options"] == options


def test_micro_invalid_options_rejected_before_client():
    async def run():
        with pytest.raises(ValueError):
            await _do_generation(
                asyncio.Queue(),
                dt=SimpleNamespace(),
                kind="image",
                prompt="test",
                ref=None,
                tid="t1",
                lang="zh",
                parts=[],
                last_media={},
                generation_options={"strength": 2},
            )

    asyncio.run(run())


def test_old_tool_blocks_have_empty_options():
    assert load_parts('[{"type":"tool","prompt":"old"}]')[0]["generation_options"] == {}


@pytest.mark.parametrize(
    "module_name,method",
    [
        ("services.pipeline_comic", "_gen_one_script"),
        ("services.pipeline_drama", "_gen_one_clip_script"),
    ],
)
def test_script_options_persist_across_sessions(module_name, method, tmp_path, monkeypatch):
    import importlib

    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session

    from models import Base, Chapter

    module = importlib.import_module(module_name)
    engine = create_engine(f"sqlite:///{tmp_path / 'chapters.db'}")
    Base.metadata.create_all(engine)
    pipeline_cls = module.ComicPipeline if "comic" in module_name else module.DramaPipeline
    pipeline = pipeline_cls(tmp_path)
    monkeypatch.setattr(pipeline, "_script_agent_context", lambda *args: (None, None))
    monkeypatch.setattr(pipeline, "_combined_chars", lambda *args: [])
    monkeypatch.setattr(module, "prompt_language", lambda *args: "en")
    data = SimpleNamespace(
        description="scene", prompt="prompt", seed=0, guidance=5, strength=1.5, sampler="EulerA"
    )

    class Agent:
        async def run(self, prompt):
            return SimpleNamespace(output=data)

    monkeypatch.setattr(module, "make_agent", lambda *args, **kwargs: Agent())
    project = SimpleNamespace(global_prompt="")
    season = SimpleNamespace(first_image="", cover_as_first_ref=False, number=1)
    with Session(engine) as db:
        ch = Chapter(project_id="project", index=0, title="test", summary="summary")
        db.add(ch)
        db.flush()
        ident = ch.id
        asyncio.run(getattr(pipeline, method)(db, project, season, 0, ch, [ch], model=object()))
        db.commit()
    with Session(engine) as db:
        restored = db.get(Chapter, ident)
        assert restored.generation_options == {"seed": 0, "guidance": 5.0, "sampler": "EulerA"}
        assert restored.prompt == "prompt"
