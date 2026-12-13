import asyncio

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from models import Base, GenerationJob, MicroMessage, MicroSession, MicroWork, Project, ProjectJob
from services import task_manager


def test_startup_cleanup_marks_interrupted_jobs_and_streams(monkeypatch):
    import db as database

    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add(
            Project(
                id="p1", kind="comic", origin="o", llm_config_id="l", drawthings_config_id="d", title="项目"
            )
        )
        db.add(MicroWork(id="w1", title="作品", llm_config_id="l"))
        db.add(MicroSession(id="s1", micro_id="w1", title="会话"))
        db.add(ProjectJob(id="pj1", project_id="p1", kind="chapters", status="running", note="1/3"))
        db.add(GenerationJob(id="gj1", micro_id="w1", session_id="s1", status="running"))
        db.add(
            MicroMessage(id=1, session_id="s1", index=0, role="assistant", content="半截", status="streaming")
        )
        db.commit()

    monkeypatch.setattr(database, "engine", engine)
    database._mark_interrupted_streams()
    with Session(engine) as db:
        pjob = db.get(ProjectJob, "pj1")
        mjob = db.get(GenerationJob, "gj1")
        message = db.get(MicroMessage, 1)
        assert pjob.status == mjob.status == "interrupted"
        assert pjob.error and pjob.finished_at and mjob.finished_at
        assert message.status == "interrupted"
    engine.dispose()


def test_broadcast_keeps_latest_when_subscriber_is_full():
    queue = asyncio.Queue(maxsize=2)
    task_manager._subscribers.add(queue)
    try:
        for index in range(4):
            task_manager.publish("job", "progress", {"current": index})
        assert queue.qsize() == 2
        latest = asyncio.run(queue.get())
        assert latest["data"]["current"] >= 2
    finally:
        task_manager._subscribers.discard(queue)
