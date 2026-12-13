"""config_store.py 专项测试：LLM / DrawThings 配置 CRUD、系统设置、默认引用清理。

配置存 SQLite（AGENTS.md：不引入配置文件），是项目/微创作的外键依赖，
此前仅被端点测试间接覆盖，这里直接锁 CRUD 与设置往返行为。
"""

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import models  # noqa: F401  注册全部表
from config_store import ConfigStore
from db import Base


@pytest.fixture()
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    s = sessionmaker(bind=engine, autoflush=False, autocommit=False)()
    try:
        yield s
    finally:
        s.close()


def _mk_llm(cs: ConfigStore, name: str = "m"):
    return cs.create_llm(name, "http://127.0.0.1:1/v1", "k", "model-x")


def test_llm_crud(db):
    cs = ConfigStore(db)
    cfg = _mk_llm(cs, "主力")
    assert cs.get_llm(cfg.id).name == "主力"
    assert [c.id for c in cs.list_llm()] == [cfg.id]

    cs.update_llm(cfg.id, name="备用", temperature=0.7)
    got = cs.get_llm(cfg.id)
    assert got.name == "备用" and abs(got.temperature - 0.7) < 1e-9

    assert cs.delete_llm(cfg.id) is True
    assert cs.get_llm(cfg.id) is None
    assert cs.delete_llm(cfg.id) is False  # 删不存在 → False，不抛


def test_drawthing_crud(db):
    cs = ConfigStore(db)
    cfg = cs.create_drawthing("本地", "http://127.0.0.1:1234")
    assert cs.get_drawthing(cfg.id).name == "本地"
    assert cs.list_drawthing()[0].id == cfg.id

    cs.update_drawthing(cfg.id, name="改名")
    assert cs.get_drawthing(cfg.id).name == "改名"

    assert cs.delete_drawthing(cfg.id) is True
    assert cs.delete_drawthing(cfg.id) is False


def test_settings_roundtrip(db):
    cs = ConfigStore(db)
    base = cs.get_settings()
    assert isinstance(base, dict)

    llm = _mk_llm(cs)
    cs.update_settings({"default_llm_config_id": llm.id})
    assert cs.get_settings().get("default_llm_config_id") == llm.id

    # 清理默认引用：清空后不再指向该配置
    cs.clear_default_ref("llm", llm.id)
    assert cs.get_settings().get("default_llm_config_id") != llm.id


def test_update_settings_unknown_keys_ignored(db):
    cs = ConfigStore(db)
    before = cs.get_settings()
    cs.update_settings({"not_a_real_key": 123})
    after = cs.get_settings()
    # 未知键不崩溃；已知键不受影响
    assert {k: v for k, v in after.items() if k in before} == {k: v for k, v in before.items() if k in after}
