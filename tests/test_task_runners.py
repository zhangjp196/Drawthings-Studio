"""后台任务 orchestrator 边界：路由只提交任务，各业务线独立执行与收尾。"""

import ast
import asyncio
from pathlib import Path
from types import SimpleNamespace

from services import jobs, task_drama
from services.task_drama import run_episode_action

ROOT = Path(__file__).resolve().parents[1]


class FakeDB:
    def __init__(self, job, project, season):
        self.objects = {
            ("ProjectJob", job.id): job,
            ("Project", project.id): project,
            ("Season", season.id): season,
        }
        self.closed = False
        self.commits = 0

    def get(self, model, object_id):
        return self.objects.get((model.__name__, object_id))

    def commit(self):
        self.commits += 1

    def rollback(self):
        pass

    def close(self):
        self.closed = True


def _context(kind: str):
    job = SimpleNamespace(
        id="job-1",
        project_id="project-1",
        kind="chapters",
        status="running",
        note="",
        error="",
        created_at="",
        updated_at="",
        finished_at="",
    )
    project = SimpleNamespace(id="project-1", kind=kind, title="标题", origin="", status="draft")
    season = SimpleNamespace(id="season-1", project_id="project-1")
    return job, project, season


def test_drama_episode_action_uses_clip_pipeline_and_finishes(monkeypatch):
    job, project, season = _context("drama")
    db = FakeDB(job, project, season)
    events = []
    calls = []

    class FakeDramaPipeline:
        async def step_clips_stream(self, db, project, season, **kwargs):
            calls.append((db, project, season, kwargs))

    fake_pipeline = SimpleNamespace(drama=FakeDramaPipeline())
    monkeypatch.setattr(task_drama, "SessionLocal", lambda: db)
    monkeypatch.setattr(task_drama, "pipeline", fake_pipeline)
    monkeypatch.setattr(
        task_drama.task_manager,
        "publish",
        lambda job_id, event, data=None: events.append((job_id, event, data or {})),
    )
    monkeypatch.setattr(task_drama.task_manager, "publish_job", lambda snapshot: None)
    control = jobs.register(job.id)

    asyncio.run(
        run_episode_action(
            job.id,
            project.id,
            season.id,
            "chapters",
            {"indices": [0], "mode": "replan"},
            "zh",
        )
    )

    assert len(calls) == 1
    assert calls[0][3]["indices"] == [0]
    assert calls[0][3]["cancel_event"] is control.event
    assert job.status == "done"
    assert db.closed
    assert jobs.get(job.id) is None
    assert events[-1][1] == "done"


def test_route_modules_do_not_own_background_task_execution():
    """长任务必须由 task_* 协调，路由模块不得自建独立 DB 会话或跑任务主体。"""
    for rel in (
        "services/api_comic.py",
        "services/api_drama.py",
        "services/api_novel.py",
        "services/api_micro.py",
    ):
        source = (ROOT / rel).read_text(encoding="utf-8")
        tree = ast.parse(source)
        assert "SessionLocal" not in source, f"{rel} 不得创建后台独立 DB 会话"
        assert "task_manager.publish(" not in source, f"{rel} 不得在路由层广播任务事件"
        names = {
            node.name for node in ast.walk(tree) if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
        }
        assert not any(name.startswith("_run_") for name in names), f"{rel} 仍含后台执行器"


def test_task_orchestrators_are_independent():
    """三套任务协调器各归其线，不互相调用，也不反向依赖路由模块。"""
    expected = {
        "services/task_comic.py": "pipeline.comic",
        "services/task_drama.py": "pipeline.drama",
        "services/task_novel.py": "novel.step_generate",
        "services/task_micro.py": "run_micro_chat",
    }
    for rel, owner_call in expected.items():
        source = (ROOT / rel).read_text(encoding="utf-8")
        assert owner_call in source
        for api_module in (
            "api_comic",
            "api_drama",
            "api_micro",
            "api_novel",
            "api_tasks",
        ):
            assert f"services.{api_module}" not in source
