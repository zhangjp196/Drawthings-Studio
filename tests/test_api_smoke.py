"""端到端冒烟（TestClient）：健康检查 / 配置 CRUD 与上限 / 系统设置 / SPA 外壳。

用 dependency_overrides 把 get_db 换到内存 SQLite——不触碰真实数据目录，
也不启动 lifespan（避免重复 init_db / 清理 tmp 等全局副作用）。
"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import main
import models  # noqa: F401
from config_store import ConfigStore
from db import Base, get_db


@pytest.fixture()
def env():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    s = sessionmaker(bind=engine, autoflush=False, autocommit=False)()
    main.app.dependency_overrides[get_db] = lambda: s
    try:
        yield TestClient(main.app), s, ConfigStore(s)
    finally:
        main.app.dependency_overrides.clear()
        s.close()


def test_health_and_spa_shell(env):
    client, _, _ = env
    assert client.get("/api/health").status_code == 200
    r = client.get("/")
    assert r.status_code == 200 and "<" in r.text  # SPA 外壳 HTML


def test_configs_list_reports_limits(env):
    client, _, _ = env
    data = client.get("/api/configs").json()
    assert data.get("llm_max") == 3 and data.get("dt_max") == 9
    assert isinstance(data.get("llm_items"), list) and isinstance(data.get("dt_items"), list)


def test_config_create_and_llm_limit(env):
    client, _, _ = env
    body = {
        "config_type": "llm",
        "name": "n",
        "base_url": "http://127.0.0.1:1/v1",
        "api_key": "k",
        "model": "m",
    }
    for i in range(3):  # 上限 3：前三个成功
        assert client.post("/api/configs", json=body).status_code == 200, f"第 {i + 1} 个应成功"
    r = client.post("/api/configs", json=body)
    assert r.status_code == 400  # 第 4 个被上限拒绝


def test_settings_update_roundtrip(env):
    client, s, cs = env
    llm = cs.create_llm("m", "http://127.0.0.1:1/v1", "k", "model-x")
    assert client.put("/api/settings", json={"default_llm_config_id": llm.id}).status_code == 200
    assert llm.id in client.get("/api/settings").text


def test_comic_ideas_bible(env):
    """漫画线对称：便签 / 设定集 CRUD 与详情回传。"""
    client, s, cs = env
    llm = cs.create_llm("m", "http://127.0.0.1:1/v1", "k", "model-x")
    cs.create_drawthing("dt", "http://127.0.0.1:1")  # 漫画创建要求存在 DrawThings 配置
    pid = client.post("/api/comics", json={"name": "设定", "llm_config_id": llm.id}).json()["id"]
    idea = client.post(f"/api/comics/{pid}/ideas", json={"text": "反转", "x": 5, "y": 6}).json()
    assert idea["ok"] and idea["id"]
    upd = client.post(f"/api/comics/{pid}/ideas/{idea['id']}", json={"text": "反转后"}).json()
    assert upd["ok"] and upd["text"] == "反转后"
    assert client.post(f"/api/comics/{pid}/ideas/{idea['id']}", json={"text": ""}).status_code == 400
    assert client.post(f"/api/comics/{pid}/ideas/999999", json={"text": "x"}).status_code == 404
    entry = client.post(f"/api/comics/{pid}/bible", json={"kind": "人物", "name": "阿零"}).json()
    assert entry["ok"] and entry["id"]
    detail = client.get(f"/api/comics/{pid}").json()
    assert detail["ideas"][0]["text"] == "反转后" and detail["bible"][0]["name"] == "阿零"
    assert client.delete(f"/api/comics/{pid}/ideas/{idea['id']}").json()["ok"]
    assert client.delete(f"/api/comics/{pid}/bible/{entry['id']}").json()["ok"]


def test_comic_chapter_versions(env):
    """漫画线对称：版本列表与恢复（恢复摘要）。"""
    from models import Chapter, ChapterVersion

    client, s, cs = env
    llm = cs.create_llm("m", "http://127.0.0.1:1/v1", "k", "model-x")
    cs.create_drawthing("dt", "http://127.0.0.1:1")
    pid = client.post("/api/comics", json={"name": "版本", "llm_config_id": llm.id}).json()["id"]
    season_id = client.get(f"/api/comics/{pid}").json()["seasons"][0]["id"]
    assert client.post(f"/api/comics/{pid}/chapters", json={"season_id": season_id}).json()["ok"]
    ch = s.query(Chapter).filter(Chapter.project_id == pid, Chapter.index == 0).one()
    s.add(ChapterVersion(chapter_id=ch.id, ts="08:00", text="旧摘要"))
    s.commit()
    versions = client.get(f"/api/comics/{pid}/chapters/0/versions").json()["versions"]
    assert [v["text"] for v in versions] == ["旧摘要"]
    assert client.post(f"/api/comics/{pid}/chapters/0/versions/{versions[0]['id']}/restore").json()["ok"]
    assert client.get(f"/api/comics/{pid}").json()["chapters"][0]["summary"] == "旧摘要"
