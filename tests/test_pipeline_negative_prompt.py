import asyncio
import importlib
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from models import Base, Chapter

LINES = [
    ("services.pipeline_comic", "ComicPipeline", "_gen_one_script"),
    ("services.pipeline_drama", "DramaPipeline", "_gen_one_clip_script"),
]


@pytest.mark.parametrize("module_name,cls,method", LINES)
@pytest.mark.parametrize("negative", ["blur, artifacts", ""])
def test_script_negative_prompt_persisted(module_name, cls, method, negative, tmp_path, monkeypatch):
    module = importlib.import_module(module_name)
    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    pipeline = getattr(module, cls)(tmp_path)
    monkeypatch.setattr(pipeline, "_script_agent_context", lambda *a: (None, None))
    monkeypatch.setattr(pipeline, "_combined_chars", lambda *a: [])
    monkeypatch.setattr(module, "prompt_language", lambda *a: "en")
    data = module._ScriptWithOptions(description="scene", prompt="positive", negative_prompt=negative)

    class Agent:
        async def run(self, prompt):
            return SimpleNamespace(output=data)

    monkeypatch.setattr(module, "make_agent", lambda *a, **kw: Agent())
    project = SimpleNamespace(global_prompt="")
    season = SimpleNamespace(first_image="", cover_as_first_ref=False, number=1)
    with Session(engine) as db:
        ch = Chapter(project_id="p", index=0, title="title", summary="summary")
        db.add(ch)
        db.flush()
        ident = ch.id
        asyncio.run(getattr(pipeline, method)(db, project, season, 0, ch, [ch], model=object()))
        db.commit()
    with Session(engine) as db:
        assert db.get(Chapter, ident).negative_prompt == negative
    assert module._ScriptWithOptions(description="old", prompt="old").negative_prompt == ""


@pytest.mark.parametrize("module_name,cls,method", LINES)
def test_chapter_generation_passes_negative_prompt(module_name, cls, method, tmp_path, monkeypatch):
    module = importlib.import_module(module_name)
    pipeline = getattr(module, cls)(tmp_path)
    calls = []

    class Client:
        def generate_image(self, prompt, ref_path, params):
            calls.append(params.copy())
            return "new.png"

        def generate_video(self, prompt, ref_video_path, params):
            calls.append(params.copy())
            return "new.mp4"

    ch = SimpleNamespace(
        title="test",
        prompt="positive",
        negative_prompt=None,
        generation_options={},
        media_path="",
        seconds=0,
        index=0,
    )

    async def script(*args, **kwargs):
        ch.negative_prompt = "blur"

    monkeypatch.setattr(pipeline, method, script)
    monkeypatch.setattr(pipeline, "_clients", lambda *a: Client())
    monkeypatch.setattr(pipeline, "_llm_cfg", lambda *a: None)
    monkeypatch.setattr(
        pipeline, "_season_chapters" if cls == "ComicPipeline" else "_episode_clips", lambda *a: [ch]
    )
    monkeypatch.setattr(pipeline, "_save", lambda *a: None)
    monkeypatch.setattr(module, "build_model", lambda *a: None)
    monkeypatch.setattr(module, "image_size", lambda *a: (512, 512)) if cls == "ComicPipeline" else None
    project = SimpleNamespace(
        auto_score=False, auto_redo=False, stop_on_low=False, score_min=60, res_width=512, res_height=512
    )
    season = SimpleNamespace(first_image="", cover_as_first_ref=False, number=1)
    db = SimpleNamespace(commit=lambda: None)
    asyncio.run(pipeline.step_generate(db, project, season))
    assert calls[0]["negative_prompt"] == "blur"
    assert ch.status == "done"


@pytest.mark.parametrize("module_name,cls,method", LINES)
@pytest.mark.parametrize("cover_kind", ["project", "season"])
def test_cover_passes_negative_and_preserves_extra(
    module_name, cls, method, cover_kind, tmp_path, monkeypatch
):
    module = importlib.import_module(module_name)
    pipeline = getattr(module, cls)(tmp_path)
    media = tmp_path / "media"
    media.mkdir()
    calls = []

    class Client:
        def generate_image(self, prompt, params):
            calls.append((prompt, params.copy()))
            path = media / "generated.png"
            path.write_bytes(b"image")
            return str(path)

    class Agent:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def run(self, prompt):
            return SimpleNamespace(output=module._CoverPrompts(prompt="base", negative_prompt="blur"))

    monkeypatch.setattr(pipeline, "_configs", lambda *a: (None, None))
    monkeypatch.setattr(module, "dt_client", lambda *a: Client())
    monkeypatch.setattr(module, "prompt_language", lambda *a: "en")
    monkeypatch.setattr(module, "build_model", lambda *a: None)
    monkeypatch.setattr(module, "make_agent", lambda *a, **kw: Agent())
    monkeypatch.setattr(pipeline, "_overall_arc", lambda *a: "")
    monkeypatch.setattr(
        pipeline, "_first_season_chars" if cls == "ComicPipeline" else "_first_episode_chars", lambda *a: []
    )
    monkeypatch.setattr(pipeline, "_combined_chars", lambda *a: [])
    monkeypatch.setattr(pipeline, "_snapshot_base", lambda path: path)
    monkeypatch.setattr(pipeline, "_save", lambda *a: None)
    project = SimpleNamespace(
        id="p", origin="story", global_prompt="", res_width=512, res_height=768, first_image_base=""
    )
    season = SimpleNamespace(id="s", title="", number=1, arc="", first_image_base="")
    if cover_kind == "project":
        asyncio.run(pipeline.generate_first_image(None, project, "extra", include_title=False))
    else:
        fn = (
            pipeline.generate_season_first_image
            if cls == "ComicPipeline"
            else pipeline.generate_episode_first_image
        )
        asyncio.run(fn(None, project, season, "extra", include_title=False))
    assert calls[0][0].startswith("base, extra")
    assert calls[0][1]["negative_prompt"] == "blur"
    assert module._CoverPrompts(prompt="old").negative_prompt == ""
