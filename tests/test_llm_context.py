import asyncio

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

from models import Base, LLMConfig
from services import llm_options
from services.agent import _model_signature, build_model, llm_model_settings


def config(**overrides):
    values = {
        "id": "llm-test",
        "name": "Local",
        "base_url": "http://127.0.0.1:11434/v1",
        "api_key": "",
        "model": "qwen",
        "thinking": "default",
        "thinking_param": "auto",
        "temperature": None,
        "context_length": 0,
    }
    values.update(overrides)
    return LLMConfig(**values)


def test_temperature_and_context_validation():
    assert llm_options.norm_temperature("") is None
    assert llm_options.norm_temperature(None) is None
    assert llm_options.norm_temperature("0") == 0
    assert llm_options.norm_temperature("0.75") == 0.75
    for bad in ("-0.1", "2.1", "abc"):
        with pytest.raises(ValueError):
            llm_options.norm_temperature(bad)
    assert llm_options.norm_context_length("") == 0
    assert llm_options.norm_context_length("0") == 0
    assert llm_options.norm_context_length("8192") == 8192
    for bad in ("100", "2000001", "1.5", "x"):
        with pytest.raises(ValueError):
            llm_options.norm_context_length(bad)


def test_history_and_prompt_are_trimmed_to_budget():
    assert llm_options.estimate_tokens("你好") == 2
    assert llm_options.estimate_tokens("hello") == 2
    history = [
        {"role": "user", "content": "旧" * 900},
        {"role": "assistant", "content": "中" * 900},
        {"role": "user", "content": "新" * 10},
    ]
    # 上下文 2048 → 预留 512 输出；前两条超出预算，只保留最新一条。
    kept = llm_options.trim_history(history, 1024, extra_tokens=200)
    assert kept == history[-1:]
    assert llm_options.trim_history(history, 0) == history
    long_text = "甲" * 2000
    clipped = llm_options.clip_for_context(long_text, 1024, 0.25)
    assert len(clipped) < len(long_text)
    assert clipped.endswith("…（已截断）")
    assert llm_options.clip_for_context(long_text, 0) == long_text


def test_temperature_reaches_model_settings_and_invalidates_cache():
    cfg = config(temperature=0.35, thinking="yes", thinking_param="enable_thinking")
    settings = llm_model_settings(cfg)
    assert settings["temperature"] == 0.35
    assert settings["extra_body"]["enable_thinking"] is True
    assert llm_model_settings(config()) is None
    model = build_model(cfg)
    try:
        assert model.settings["temperature"] == 0.35
        before = _model_signature(cfg)
        cfg.temperature = 0.8
        assert _model_signature(cfg) != before
        assert build_model(cfg) is not model
    finally:
        from services import agent

        with agent._model_cache_lock:
            cached = [item[1] for item in agent._model_cache.values()]
            agent._model_cache.clear()
        for item in cached:
            asyncio.run(item.provider._client.close())


def test_migration_adds_llm_generation_columns(monkeypatch):
    import db as database

    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with engine.begin() as conn:
        # 模拟旧库：有 llm_configs，但还没有新加的生成参数字段
        conn.execute(text("ALTER TABLE llm_configs DROP COLUMN temperature"))
        conn.execute(text("ALTER TABLE llm_configs DROP COLUMN context_length"))
        conn.execute(
            text(
                "INSERT INTO llm_configs (id, name, base_url, api_key, model) VALUES ('old', 'n', 'u', '', 'm')"
            )
        )
    monkeypatch.setattr(database, "engine", engine)
    database._migrate()
    database._migrate()  # 幂等
    with engine.connect() as conn:
        columns = {row[1] for row in conn.execute(text("PRAGMA table_info(llm_configs)"))}
        row = conn.execute(text("SELECT temperature, context_length FROM llm_configs WHERE id = 'old'")).one()
    assert {"temperature", "context_length"} <= columns
    assert row.temperature is None
    assert row.context_length == 0
    engine.dispose()


def test_store_persists_and_preserves_generation_fields():
    from config_store import ConfigStore

    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        store = ConfigStore(session)
        cfg = store.create_llm("n", "http://localhost", "", "m", temperature=0.2, context_length=8192)
        assert cfg.temperature == 0.2 and cfg.context_length == 8192
        store.update_llm(cfg.id, name="renamed")  # 未提供 = 保留
        assert cfg.temperature == 0.2 and cfg.context_length == 8192
        store.update_llm(cfg.id, temperature=None, context_length=0)  # 显式清空
        assert cfg.temperature is None and cfg.context_length == 0
    engine.dispose()


class _Request:
    headers = {"accept-language": "zh"}

    def __init__(self, body):
        self.body = body

    async def json(self):
        return self.body


def test_config_api_round_trip_and_validation():
    import asyncio

    from fastapi import HTTPException

    import main
    from services.api_common import _llm_view

    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        body = {
            "config_type": "llm",
            "name": "Local",
            "base_url": "http://127.0.0.1:11434/v1",
            "model": "qwen",
            "temperature": "0.4",
            "context_length": "8192",
        }
        asyncio.run(main.config_create(_Request(body), session))
        cfg = session.query(LLMConfig).one()
        view = _llm_view(cfg)
        assert view["temperature"] == 0.4 and view["context_length"] == 8192
        # 更新时省略字段 = 保留；显式 null / 0 = 恢复默认 / 不限制
        asyncio.run(
            main.config_update(
                _Request({"name": "Renamed", "base_url": cfg.base_url, "model": "qwen"}),
                "llm",
                cfg.id,
                session,
            )
        )
        session.refresh(cfg)
        assert cfg.temperature == 0.4 and cfg.context_length == 8192
        asyncio.run(
            main.config_update(
                _Request(
                    {
                        "name": "Renamed",
                        "base_url": cfg.base_url,
                        "model": "qwen",
                        "temperature": None,
                        "context_length": 0,
                    }
                ),
                "llm",
                cfg.id,
                session,
            )
        )
        session.refresh(cfg)
        assert cfg.temperature is None and cfg.context_length == 0
        with pytest.raises(HTTPException):
            asyncio.run(main.config_create(_Request({**body, "temperature": "3"}), session))
        with pytest.raises(HTTPException):
            asyncio.run(main.config_create(_Request({**body, "context_length": "100"}), session))
    engine.dispose()


def test_history_limit_grows_with_context_window():
    from services.api_micro import _history_limit

    assert _history_limit(config(context_length=0)) == 20
    assert _history_limit(config(context_length=2048)) == 20
    assert _history_limit(config(context_length=32_000)) == 200
