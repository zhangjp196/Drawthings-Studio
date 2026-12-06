"""Release resource collection and endpoint probe regressions."""

import asyncio
import runpy
from pathlib import Path
from types import SimpleNamespace

import drawthings_py
import pytest

from services import drawthings


def test_spec_collects_real_drawthings_resources(monkeypatch):
    # Execute the actual spec, replacing build steps but retaining the real data collector.
    hooks = pytest.importorskip("PyInstaller.utils.hooks")
    monkeypatch.setattr(hooks, "copy_metadata", lambda _: [])
    monkeypatch.setattr(hooks, "collect_all", lambda _: ([], [], []))
    captured = {}

    def analysis(*args, **kwargs):
        captured.update(kwargs)
        return SimpleNamespace(pure=[], scripts=[], binaries=[], datas=[])

    runpy.run_path(
        str(Path(__file__).resolve().parents[1] / "Drawthings Studio.spec"),
        init_globals={
            "Analysis": analysis,
            "PYZ": lambda *a, **k: None,
            "EXE": lambda *a, **k: None,
            "COLLECT": lambda *a, **k: None,
            "BUNDLE": lambda *a, **k: None,
        },
    )
    resource_dir = Path(drawthings_py.__file__).parent / "resources"
    actual = {
        Path(dest) / Path(source).name
        for source, dest in captured["datas"]
        if Path(source).is_relative_to(resource_dir)
    }
    expected = {
        Path("drawthings_py/resources") / path.relative_to(resource_dir)
        for path in resource_dir.rglob("*")
        if path.is_file() and "__pycache__" not in path.parts
    }
    assert expected
    assert expected <= actual
    assert "drawthings_py.resources" in captured["hiddenimports"]


def test_probe_reports_models_and_closes_connection(monkeypatch):
    calls = []

    class Service:
        async def connect(self):
            calls.append("connect")

        async def get_models(self, refresh_cache):
            assert refresh_cache is False
            return SimpleNamespace(models=[{"file": "one.ckpt"}, {"file": "two.ckpt"}])

        async def close(self):
            calls.append("close")

    monkeypatch.setattr(drawthings_py.DrawThings, "grpc", lambda **kwargs: Service())
    drawthings._PROBE_CACHE.clear()
    result = drawthings.probe_endpoint("probe-test", 7859)
    assert result["online"] is True
    assert result["models"] == 2
    assert result["error"] == ""
    assert calls == ["connect", "close"]


def test_probe_timeout_closes_connection(monkeypatch):
    calls = []

    class Service:
        async def connect(self):
            await asyncio.Event().wait()

        async def close(self):
            calls.append("close")

    monkeypatch.setattr(drawthings_py.DrawThings, "grpc", lambda **kwargs: Service())
    drawthings._PROBE_CACHE.clear()
    result = drawthings.probe_endpoint("probe-timeout-test", 7859, timeout=0.01)
    assert result["online"] is False
    assert result["error"]
    assert calls == ["close"]
