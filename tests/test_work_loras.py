import asyncio
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from config_store import ConfigStore
from models import Base, MicroWork, Project
from services import api_comic, api_drama, api_micro
from services.capabilities import dt_client


class Request:
    headers = {}

    def __init__(self, body):
        self.body = body

    async def json(self):
        return self.body


@pytest.fixture
def db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        yield session
    engine.dispose()


def configs(db):
    store = ConfigStore(db)
    llm = store.create_llm("llm", "http://localhost", "", "model")
    dt = store.create_drawthing(
        "dt",
        "localhost:7859",
        model_image="legacy",
        generation_image={"loras": [{"file": "old", "weight": 0.4}], "guidance": 3},
    )
    return llm, dt


def test_client_inheritance_and_overrides(db, tmp_path):
    _, cfg = configs(db)
    subject = SimpleNamespace(dt_model_image="chosen", dt_loras_image=None, dt_loras_video=[])
    client = dt_client(cfg, tmp_path, subject)
    assert client.model_image == "chosen"
    assert client.generation_image["loras"] == [{"file": "old", "weight": 0.4}]
    subject.dt_loras_image = []
    client = dt_client(cfg, tmp_path, subject)
    assert client.generation_image == {"loras": [], "guidance": 3}
    subject.dt_loras_image = [{"file": "new", "weight": 0.8}]
    client = dt_client(cfg, tmp_path, subject)
    assert client.generation_image["loras"] == subject.dt_loras_image
    assert cfg.generation_image["loras"][0]["file"] == "old"


@pytest.mark.parametrize("module,kind", [(api_comic, "comic"), (api_drama, "drama")])
def test_project_settings_preserve_omitted_and_validate(db, module, kind):
    llm, dt = configs(db)
    project = Project(
        id="p",
        kind=kind,
        origin="x",
        llm_config_id=llm.id,
        drawthings_config_id=dt.id,
        dt_model_image="chosen",
        dt_loras_image=None,
        dt_loras_video=[{"file": "v", "weight": 1}],
    )
    db.add(project)
    db.commit()
    body = {"llm_config_id": llm.id, "drawthings_config_id": dt.id, "dt_loras_image": []}
    asyncio.run(module.project_config_update(Request(body), "p", db))
    db.refresh(project)
    assert project.dt_model_image == "chosen"
    assert project.dt_loras_image == []
    assert project.dt_loras_video == [{"file": "v", "weight": 1}]
    body["dt_loras_image"] = [{"file": ""}]
    with pytest.raises(HTTPException) as error:
        asyncio.run(module.project_config_update(Request(body), "p", db))
    assert error.value.status_code == 400


def test_micro_create_and_update(db):
    llm, dt = configs(db)
    body = {
        "title": "work",
        "llm_config_id": llm.id,
        "drawthings_config_id": dt.id,
        "dt_loras_image": [{"file": "style", "weight": 0.5}],
    }
    result = asyncio.run(api_micro.micro_create(Request(body), db))
    work = db.get(MicroWork, result["id"])
    assert work.dt_loras_image == [{"file": "style", "weight": 0.5}]
    assert work.dt_loras_video == []
    body.pop("dt_loras_image")
    asyncio.run(api_micro.micro_work_settings(Request(body), work.id, db))
    db.refresh(work)
    assert work.dt_loras_image == [{"file": "style", "weight": 0.5}]
    body["dt_loras_image"] = None
    asyncio.run(api_micro.micro_work_settings(Request(body), work.id, db))
    db.refresh(work)
    assert work.dt_loras_image is None


def test_migration_preserves_legacy_inheritance(db, monkeypatch):
    from sqlalchemy import text

    import db as database

    llm, dt = configs(db)
    db.add(Project(id="old-p", kind="comic", origin="x", llm_config_id=llm.id, drawthings_config_id=dt.id))
    db.add(MicroWork(id="old-m", title="old", llm_config_id=llm.id))
    db.commit()
    engine = db.get_bind()
    with engine.begin() as conn:
        for table in ("projects", "micro_works"):
            for kind in ("image", "video"):
                conn.execute(text(f"ALTER TABLE {table} DROP COLUMN dt_loras_{kind}"))
    monkeypatch.setattr(database, "engine", engine)
    database._migrate()
    database._migrate()
    db.expire_all()
    assert db.get(Project, "old-p").dt_loras_image is None
    assert db.get(MicroWork, "old-m").dt_loras_video is None


@pytest.mark.parametrize("name", ["comic", "drama"])
def test_new_project_defaults_to_empty_loras(db, tmp_path, name):
    from services.pipeline_comic import ComicPipeline
    from services.pipeline_drama import DramaPipeline

    llm, dt = configs(db)
    pipeline = (ComicPipeline if name == "comic" else DramaPipeline)(tmp_path)
    project = pipeline.create(db, name, "origin", llm.id, dt.id)
    assert project.dt_loras_image == []
    assert project.dt_loras_video == []
