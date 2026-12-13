"""db.py 启动迁移测试（子进程隔离 DATA_DIR）：旧库补列、数据保留、备份触发、幂等。

迁移含 DROP/RENAME 等不可逆操作且零测试覆盖是数据丢失风险点，这里用
「旧 schema fixture → init_db → 断言」锁住核心行为。子进程运行避免
污染pytest进程内已绑定的全局 engine（db.DB_PATH 在 import 时固定）。
"""

import os
import sqlite3
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _run_init(data_dir: Path) -> None:
    env = {**os.environ, "DATA_DIR": str(data_dir)}
    r = subprocess.run(
        [sys.executable, "-c", "import db; db.init_db()"],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
    )
    assert r.returncode == 0, f"init_db 失败:\n{r.stderr[-2000:]}"


def _make_old_db(data_dir: Path) -> None:
    """模拟旧版本库：micro_works 缺 work_kind/score_mode 等新列。"""
    data_dir.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(data_dir / "app.db")
    con.execute(
        "CREATE TABLE micro_works (id VARCHAR(12) PRIMARY KEY, title VARCHAR(200), "
        "llm_config_id VARCHAR(12), created_at VARCHAR(40))"
    )
    con.execute(
        "INSERT INTO micro_works (id, title, llm_config_id, created_at) VALUES ('w1', '旧作品', 'x', '2024-01-01')"
    )
    con.commit()
    con.close()


def test_old_db_gets_new_columns_data_kept(tmp_path):
    _make_old_db(tmp_path)
    _run_init(tmp_path)

    con = sqlite3.connect(tmp_path / "app.db")
    cols = {r[1] for r in con.execute("PRAGMA table_info(micro_works)")}
    row = con.execute("SELECT title, work_kind, score_mode FROM micro_works WHERE id='w1'").fetchone()
    con.close()

    assert "work_kind" in cols and "score_mode" in cols and "dt_loras_image" in cols
    assert row[0] == "旧作品"  # 数据保留
    assert row[1] == "visual"  # 新列默认值生效（旧数据按 visual 处理）
    # 纯 ADD COLUMN 不算结构性迁移 → 不触发备份（设计约定，见 _needs_migration）
    assert not (tmp_path / "backups").exists()


def test_structural_migration_drops_deprecated_column_and_backs_up(tmp_path):
    """结构性迁移（DROP 废弃列）：先备份再删列，其余数据保留。"""
    tmp_path.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(tmp_path / "app.db")
    con.execute("CREATE TABLE llm_configs (id VARCHAR(12) PRIMARY KEY, name VARCHAR(100), mode VARCHAR(10))")
    con.execute("INSERT INTO llm_configs (id, name, mode) VALUES ('c1', '旧配置', 'fast')")
    con.commit()
    con.close()

    _run_init(tmp_path)

    con = sqlite3.connect(tmp_path / "app.db")
    cols = {r[1] for r in con.execute("PRAGMA table_info(llm_configs)")}
    row = con.execute("SELECT name FROM llm_configs WHERE id='c1'").fetchone()
    con.close()
    assert "mode" not in cols  # 废弃列被删除
    assert row == ("旧配置",)  # 保留列数据完好
    backups = list((tmp_path / "backups").glob("*"))
    assert backups, "结构性迁移前应生成数据库备份"


def test_init_db_idempotent(tmp_path):
    """连续两次 init_db：第二次无错、数据完好（启动幂等约定）。"""
    _make_old_db(tmp_path)
    _run_init(tmp_path)
    _run_init(tmp_path)

    con = sqlite3.connect(tmp_path / "app.db")
    n = con.execute("SELECT COUNT(*) FROM micro_works WHERE id='w1'").fetchone()[0]
    con.close()
    assert n == 1


def test_micro_rename_migration_restores_structure_and_columns(tmp_path):
    """微创作旧→新结构迁移（micro_sessions 改名重建）：数据保留 + 改名后新列补齐。

    回归点：_migrate 给 micro_works 补列发生在空表被改名迁移删除之前，
    旧 schema 顶替后新列丢失（work_kind 等）——迁移后必须按同一 map 修复补齐。
    """
    tmp_path.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(tmp_path / "app.db")
    # 旧结构：配置随会话；没有 micro_works 表
    con.execute(
        "CREATE TABLE micro_sessions (id VARCHAR(12) PRIMARY KEY, title VARCHAR(200), "
        "llm_config_id VARCHAR(12), drawthings_config_id VARCHAR(12), "
        "created_at VARCHAR(40), updated_at VARCHAR(40))"
    )
    con.execute("INSERT INTO micro_sessions VALUES ('s1','旧会话一','x','y','2024-01-01','2024-01-02')")
    con.execute("INSERT INTO micro_sessions VALUES ('s2','旧会话二','x','y','2024-01-03','2024-01-04')")
    con.execute(
        "CREATE TABLE micro_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id VARCHAR(12), "
        '"index" INTEGER, role VARCHAR(10), content TEXT, media_url VARCHAR(500), prompt TEXT)'
    )
    con.execute(
        'INSERT INTO micro_messages (session_id, "index", role, content, media_url, prompt) '
        "VALUES ('s1',0,'user','你好','','')"
    )
    con.execute(
        'INSERT INTO micro_messages (session_id, "index", role, content, media_url, prompt) '
        "VALUES ('s1',1,'assistant','正文A','','')"
    )
    con.commit()
    con.close()

    _run_init(tmp_path)

    con = sqlite3.connect(tmp_path / "app.db")
    cols = {r[1] for r in con.execute("PRAGMA table_info(micro_works)")}
    works = con.execute("SELECT id, title, work_kind FROM micro_works ORDER BY id").fetchall()
    sessions = con.execute("SELECT id, micro_id, title FROM micro_sessions ORDER BY id").fetchall()
    msgs = con.execute("SELECT session_id, role, content FROM micro_messages ORDER BY id").fetchall()
    backup = con.execute("SELECT COUNT(*) FROM sqlite_master WHERE name='_micro_messages_backup'").fetchone()[
        0
    ]
    con.close()

    assert "work_kind" in cols and "score_mode" in cols and "dt_loras_image" in cols
    assert works == [("s1", "旧会话一", "visual"), ("s2", "旧会话二", "visual")]
    # 旧会话整体变成作品「默认会话」（id==micro_id），历史消息保留
    assert sessions == [("s1", "s1", "默认会话"), ("s2", "s2", "默认会话")]
    assert msgs == [("s1", "user", "你好"), ("s1", "assistant", "正文A")]
    assert backup == 0  # 备份表已清理
    # 改名重建 = 结构性迁移 → 备份已生成
    assert list((tmp_path / "backups").glob("*"))
