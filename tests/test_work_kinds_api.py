"""comic / drama / micro 端点行为测试（参数化覆盖双线，刻意对称）。

两条业务线的路由此前只有结构性对称检查（test_contracts.py），没有行为断言；
这里用 TestClient + 内存库锁住：项目生命周期、入参校验、跨项目季守卫、
微创作 work_kind 与小说导出类型门。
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
from models import MicroMessage, MicroSession, Season


@pytest.fixture()
def env():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    s = sessionmaker(bind=engine, autoflush=False, autocommit=False)()
    main.app.dependency_overrides[get_db] = lambda: s
    cs = ConfigStore(s)
    llm = cs.create_llm("m", "http://127.0.0.1:1/v1", "k", "model-x")
    dt = cs.create_drawthing("本地", "http://127.0.0.1:1234")
    try:
        yield TestClient(main.app), s, llm, dt
    finally:
        main.app.dependency_overrides.clear()
        s.close()


LINES = [("comic", "/api/comics"), ("drama", "/api/dramas")]


@pytest.mark.parametrize("kind,base", LINES)
def test_project_lifecycle(env, kind, base):
    client, s, llm, dt = env
    r = client.post(base, json={"name": f"{kind}-项目", "llm_config_id": llm.id})
    assert r.status_code == 200
    pid = r.json()["id"]

    assert pid in client.get(base).text  # 列表可见
    detail = client.get(f"{base}/{pid}").json()
    assert detail["project"]["id"] == pid

    assert client.post(f"{base}/{pid}/delete").status_code == 200
    assert client.get(f"{base}/{pid}").status_code == 404


@pytest.mark.parametrize("kind,base", LINES)
def test_project_create_validation(env, kind, base):
    client, s, llm, dt = env
    assert client.post(base, json={"name": "", "llm_config_id": llm.id}).status_code == 400
    assert client.post(base, json={"name": "x", "llm_config_id": "nope"}).status_code == 400


@pytest.mark.parametrize("kind,base", LINES)
def test_cross_project_season_guard(env, kind, base):
    """季必须属于本项目：用 A 项目的季 id 打 B 项目 → 404（防写坏他项目）。"""
    client, s, llm, dt = env
    pa = client.post(base, json={"name": "A", "llm_config_id": llm.id}).json()["id"]
    pb = client.post(base, json={"name": "B", "llm_config_id": llm.id}).json()["id"]
    sid = s.query(Season).filter(Season.project_id == pa).first().id  # A 的首季

    # 跨项目：404
    assert client.patch(f"{base}/{pb}/seasons/{sid}", json={"title": "x"}).status_code == 404
    # 本项目：正常保存
    assert client.patch(f"{base}/{pa}/seasons/{sid}", json={"title": "新季名"}).status_code == 200


def test_micro_work_kind_and_export_gates(env):
    client, s, llm, dt = env
    # visual（默认）与 novel 两种创作类型
    vid = client.post("/api/micro", json={"title": "v", "llm_config_id": llm.id}).json()["id"]
    nid = client.post(
        "/api/micro", json={"title": "n", "llm_config_id": llm.id, "work_kind": "novel"}
    ).json()["id"]
    assert "visual" in client.get(f"/api/micro/{vid}").text
    assert "novel" in client.get(f"/api/micro/{nid}").text

    # 类型门：visual 作品不能走小说文本导出；novel 无内容 → 400（非 500）
    assert client.get(f"/api/micro/{vid}/text/export").status_code == 400
    assert client.get(f"/api/micro/{nid}/text/export").status_code == 400


def test_micro_create_validation(env):
    client, s, llm, dt = env
    assert client.post("/api/micro", json={"title": "", "llm_config_id": llm.id}).status_code == 400
    assert client.post("/api/micro", json={"title": "x", "llm_config_id": "nope"}).status_code == 400


def test_micro_novel_text_export_200(env):
    """novel 作品导出 TXT 正向路径：按会话顺序合并、只取助手文本、用户消息不计入。"""
    client, s, llm, dt = env
    nid = client.post(
        "/api/micro", json={"title": "n", "llm_config_id": llm.id, "work_kind": "novel"}
    ).json()["id"]
    s.add_all(
        [
            MicroSession(id="t1", micro_id=nid, title="第一章", created_at="2024-01-01"),
            MicroSession(id="t2", micro_id=nid, title="第二章", created_at="2024-01-02"),
            MicroMessage(session_id="t1", index=0, role="user", content="用户指令"),
            MicroMessage(session_id="t1", index=1, role="assistant", content="正文甲"),
            MicroMessage(session_id="t2", index=0, role="assistant", content="正文乙"),
        ]
    )
    s.commit()

    r = client.get(f"/api/micro/{nid}/text/export")
    assert r.status_code == 200
    assert "正文甲" in r.text and "正文乙" in r.text
    assert "用户指令" not in r.text  # 用户消息不计入
    assert "## 第一章" in r.text and "## 第二章" in r.text  # 多会话带标题分节


@pytest.mark.parametrize("ep", ["zip", "pdf", "video"])
def test_drama_export_missing_project_404(env, ep):
    """短剧导出端点：项目不存在 → 404（在任何重活之前拦截）。"""
    client, s, llm, dt = env
    assert client.get(f"/api/dramas/nope/export/{ep}").status_code == 404
