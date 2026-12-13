"""pipeline 编排测试（mock LLM 边界，DB/编排全真）：创建/首季、季大纲、全局角色、错误路径。

只 mock make_agent/build_model（LLM 边界）——锁住「结构化输出 → 落库」的编排行为；
漫画/短剧参数化对称覆盖（两条线方法名不同：step_season_arc ↔ step_episode_arc，
经门面分发；step_project_chars 两线同名）。
"""

import asyncio
import json
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import models  # noqa: F401
from config_store import ConfigStore
from db import Base
from services.agent import CharacterOut, CharsOut, SeasonArcOut
from services.pipeline import Pipeline


@pytest.fixture()
def env(tmp_path):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    s = sessionmaker(bind=engine, autoflush=False, autocommit=False)()
    cs = ConfigStore(s)
    llm = cs.create_llm("m", "http://127.0.0.1:1/v1", "k", "model-x")
    dt = cs.create_drawthing("本地", "http://127.0.0.1:1234")
    try:
        yield Pipeline(tmp_path), s, llm, dt
    finally:
        s.close()


class _FakeAgent:
    """替代 pydantic_ai agent：async 上下文管理器 + run() 返回固定结构化输出。"""

    def __init__(self, output):
        self._output = output
        self.calls = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def run(self, *a, **k):
        self.calls.append(a)
        return SimpleNamespace(output=self._output)


def _patch_llm(monkeypatch, kind, output):
    module = "pipeline_comic" if kind == "comic" else "pipeline_drama"
    mod = __import__(f"services.{module}", fromlist=["make_agent"])
    fake = _FakeAgent(output)
    monkeypatch.setattr(mod, "make_agent", lambda *a, **k: fake)
    monkeypatch.setattr(mod, "build_model", lambda cfg: object())
    return fake


@pytest.mark.parametrize("kind", ["comic", "drama"])
def test_create_and_first_season(env, kind):
    """创建项目 → kind 正确、默认带首季（季号 1）。"""
    pipeline, s, llm, dt = env
    project = pipeline.create(s, kind, "主题", llm.id, dt.id, title="主题")
    assert project.kind == kind
    seasons = pipeline.ensure_first_season(s, project)
    assert seasons.number == 1


@pytest.mark.parametrize("kind", ["comic", "drama"])
def test_step_season_arc(env, monkeypatch, kind):
    """季大纲步骤：模型输出（arc+beats+title）→ 落库；未命名项目采用模型标题。"""
    pipeline, s, llm, dt = env
    project = pipeline.create(s, kind, "主题", llm.id, dt.id, title="主题")
    season = pipeline.ensure_first_season(s, project)
    fake = _patch_llm(
        monkeypatch, kind, SeasonArcOut(title="新标题", arc="开端A发展B高潮C结局D", beats=["b1", "b2"])
    )
    asyncio.run(pipeline.step_season_arc(s, project, season, lang="zh"))
    assert fake.calls, "agent.run 应被调用"
    s.refresh(season)
    s.refresh(project)
    assert "开端A" in (season.arc or "") and "b1" in (season.arc or "")
    assert project.title == "新标题"


@pytest.mark.parametrize("kind", ["comic", "drama"])
def test_step_project_chars(env, monkeypatch, kind):
    """全局角色步骤：模型角色 → 去重落库（id/name/description）。"""
    pipeline, s, llm, dt = env
    project = pipeline.create(s, kind, "主题", llm.id, dt.id, title="主题")
    _patch_llm(monkeypatch, kind, CharsOut(characters=[CharacterOut(name="甲", description="描述甲")]))
    line = pipeline._of(project)
    asyncio.run(line.step_project_chars(s, project, lang="zh"))
    s.refresh(project)
    chars = json.loads(project.characters or "[]")  # Text 列存 JSON 字符串
    assert any(c.get("name") == "甲" and c.get("description") == "描述甲" for c in chars)


@pytest.mark.parametrize("kind", ["comic", "drama"])
def test_step_season_arc_empty_output_raises(env, monkeypatch, kind):
    """模型未返回大纲内容 → RuntimeError（路由层转 4xx/任务失败，不静默）。"""
    pipeline, s, llm, dt = env
    project = pipeline.create(s, kind, "主题", llm.id, dt.id, title="主题")
    season = pipeline.ensure_first_season(s, project)
    _patch_llm(monkeypatch, kind, SeasonArcOut(title="", arc="", beats=[]))
    with pytest.raises(RuntimeError):
        asyncio.run(pipeline.step_season_arc(s, project, season, lang="zh"))
