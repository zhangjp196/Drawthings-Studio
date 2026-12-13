import asyncio
from pathlib import Path
from types import SimpleNamespace

import services.pipeline_comic as comic_module
import services.pipeline_drama as drama_module
from services.pipeline_comic import ComicPipeline
from services.pipeline_drama import DramaPipeline


def test_comic_planning_makes_one_llm_call_per_chapter(tmp_path, monkeypatch):
    pipe = ComicPipeline(Path(tmp_path))
    calls = []
    monkeypatch.setattr(comic_module, "build_model", lambda cfg: object())
    pipe._llm_cfg = lambda *args: object()
    pipe._require_season_arc = lambda *args: "大纲"
    pipe._require_season_chars = lambda *args: "角色"
    pipe._save = lambda *args: None
    pipe._rebuild_chapters = lambda *args: None

    async def fake_count(*args, **kwargs):
        return 3

    async def fake_one(db, project, season, lang, i, n, prior, model=None):
        calls.append(i)
        return (f"第{i}章", "摘要")

    pipe._plan_chapter_count = fake_count
    pipe._plan_one_chapter = fake_one
    project = SimpleNamespace(status="", global_prompt="")
    season = SimpleNamespace(count_min=0, count_max=0)

    asyncio.run(pipe.step_chapters(None, project, season))
    assert calls == [1, 2, 3]


def test_drama_planning_makes_one_llm_call_per_clip(tmp_path, monkeypatch):
    pipe = DramaPipeline(Path(tmp_path))
    calls = []
    monkeypatch.setattr(drama_module, "build_model", lambda cfg: object())
    pipe._llm_cfg = lambda *args: object()
    pipe._require_episode_arc = lambda *args: "大纲"
    pipe._require_season_chars = lambda *args: "角色"
    pipe._save = lambda *args: None
    pipe._rebuild_clips = lambda *args: None

    async def fake_count(*args, **kwargs):
        return 2

    async def fake_one(db, project, season, lang, i, n, prior, model=None):
        calls.append(i)
        return (f"第{i}段", "摘要", 5)

    pipe._plan_clip_count = fake_count
    pipe._plan_one_clip = fake_one
    project = SimpleNamespace(status="", global_prompt="")
    season = SimpleNamespace(count_min=0, count_max=0)

    asyncio.run(pipe.step_clips(None, project, season))
    assert calls == [1, 2]
