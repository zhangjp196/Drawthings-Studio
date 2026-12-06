"""Draw Things options survive configuration and reach the FlatBuffer."""

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from config_store import ConfigStore
from models import Base
from services.api_common import _dt_gen_fields, _dt_view
from services.drawthings_options import apply_generation_options, validate_generation_options


def test_options_persist_and_old_update_preserves_them():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        store = ConfigStore(db)
        options = {"loras": [{"file": "style.ckpt", "weight": 0.7}], "guidance": 0}
        cfg = store.create_drawthing(
            "test", "localhost:7859", **_dt_gen_fields({"generation_image": options})
        )
        store.update_drawthing(cfg.id, name="renamed", **_dt_gen_fields({}))
        assert _dt_view(store.get_drawthing(cfg.id))["generation_image"] == options
        store.update_drawthing(cfg.id, **_dt_gen_fields({"generation_image": {}}))
        assert _dt_view(store.get_drawthing(cfg.id))["generation_image"] == {}


@pytest.mark.parametrize(
    "options",
    [
        None,
        {"loras": "x"},
        {"loras": [{"file": ""}]},
        {"loras": [{"file": "x", "weight": float("nan")}]},
        {"loras": [{"file": "x"}, {"file": "x"}]},
        {"seed": True},
        {"seed": -2},
        {"guidance": 51},
        {"strength": -0.1},
        {"sampler": "unknown"},
        {"unexpected": 1},
        {"tiled_decoding": None},
        {"tea_cache": 1},
        {"tiled_diffusion": "true"},
        {"decoding_tile_width": 0},
        {"decoding_tile_width": 65},
        {"diffusion_tile_height": True},
        {"diffusion_tile_width": 4160},
        {"decoding_tile_overlap": -64},
        {"diffusion_tile_overlap": 4096},
        {"decoding_tile_width": 256, "decoding_tile_overlap": 256},
    ],
)
def test_invalid_options_are_rejected(options):
    with pytest.raises(HTTPException) as error:
        _dt_gen_fields({"generation_image": options})
    assert error.value.status_code == 400


def test_flatbuffer_preserves_preset_and_applies_options():
    from drawthings_py import Configs
    from drawthings_py.generated.dt_grpc.config_generated import GenerationConfiguration

    cfg = Configs.from_preset("qwen_image_2512_lightning")
    preset = cfg["loras"][0]["file"]
    options = validate_generation_options(
        {
            "loras": [{"file": preset, "weight": 0.5}, {"file": "style.ckpt", "weight": -0.25}],
            "sampler": "EulerA",
            "seed": 42,
            "guidance": 2.5,
            "strength": 0.6,
        }
    )
    apply_generation_options(cfg, options)
    fbs = GenerationConfiguration.GetRootAs(cfg.to_fbs(), 0)
    assert fbs.LorasLength() == 2
    assert fbs.Loras(0).File().decode() == preset
    assert fbs.Loras(0).Weight() == pytest.approx(0.5)
    assert fbs.Loras(1).File() == b"style.ckpt"
    assert fbs.Loras(1).Weight() == pytest.approx(-0.25)
    assert fbs.Sampler() == 1
    assert fbs.Seed() == 42
    assert fbs.GuidanceScale() == pytest.approx(2.5)
    assert fbs.Strength() == pytest.approx(0.6)


def test_performance_options_persist_and_serialize_as_sdk_units():
    from drawthings_py import Configs
    from drawthings_py.generated.dt_grpc.config_generated import GenerationConfiguration

    options = {
        "tiled_decoding": True,
        "decoding_tile_width": 768,
        "decoding_tile_height": 512,
        "decoding_tile_overlap": 128,
        "tiled_diffusion": True,
        "diffusion_tile_width": 1024,
        "diffusion_tile_height": 896,
        "diffusion_tile_overlap": 192,
        "tea_cache": True,
    }
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        store = ConfigStore(db)
        cfg_record = store.create_drawthing(
            "test", "localhost:7859", **_dt_gen_fields({"generation_video": options})
        )
        persisted = _dt_view(store.get_drawthing(cfg_record.id))["generation_video"]
        assert persisted == options
        cfg = Configs.from_preset("qwen_image_2512_lightning")
        apply_generation_options(cfg, persisted)
        fbs = GenerationConfiguration.GetRootAs(cfg.to_fbs(), 0)
        assert (
            fbs.TiledDecoding(),
            fbs.DecodingTileWidth(),
            fbs.DecodingTileHeight(),
            fbs.DecodingTileOverlap(),
        ) == (True, 12, 8, 2)
        assert (
            fbs.TiledDiffusion(),
            fbs.DiffusionTileWidth(),
            fbs.DiffusionTileHeight(),
            fbs.DiffusionTileOverlap(),
        ) == (True, 16, 14, 3)
        assert fbs.TeaCache() is True


def test_enabled_tiling_without_dimensions_uses_sdk_defaults():
    from drawthings_py import Configs
    from drawthings_py.generated.dt_grpc.config_generated import GenerationConfiguration

    cfg = Configs.from_preset("qwen_image_2512_lightning")
    apply_generation_options(cfg, {"tiled_decoding": True, "tiled_diffusion": True})
    fbs = GenerationConfiguration.GetRootAs(cfg.to_fbs(), 0)
    assert (fbs.DecodingTileWidth(), fbs.DecodingTileHeight(), fbs.DecodingTileOverlap()) == (10, 10, 2)
    assert (fbs.DiffusionTileWidth(), fbs.DiffusionTileHeight(), fbs.DiffusionTileOverlap()) == (16, 16, 2)


def test_performance_preserves_preset_and_checks_effective_overlap():
    cfg = {
        "tiled_decoding": True,
        "decoding_tile_width": 512,
        "decoding_tile_height": 512,
        "decoding_tile_overlap": 128,
        "tea_cache": True,
    }
    apply_generation_options(cfg, {})
    assert cfg["tiled_decoding"] is True and cfg["tea_cache"] is True
    with pytest.raises(ValueError, match="overlap"):
        apply_generation_options(cfg, {"decoding_tile_width": 128})
    assert cfg["decoding_tile_width"] == 512
    apply_generation_options(cfg, {"tiled_decoding": False, "tea_cache": False})
    assert cfg["tiled_decoding"] is False and cfg["tea_cache"] is False


def test_empty_loras_keep_preset():
    cfg = {"loras": [{"file": "preset.ckpt", "weight": 1}]}
    apply_generation_options(cfg, {"loras": []})
    assert cfg["loras"] == [{"file": "preset.ckpt", "weight": 1}]


@pytest.mark.parametrize("video", [False, True])
def test_generation_params_override_config_and_validate(monkeypatch, tmp_path, video):
    import asyncio
    from types import SimpleNamespace

    import drawthings_py

    import services.drawthings as dt_module

    client = dt_module.DrawThingsClient(
        SimpleNamespace(base_url="localhost:7859", model_image="flux", model_video="flux"), tmp_path
    )
    options = {
        "guidance": 2,
        "loras": [{"file": "style.ckpt", "weight": 1}],
        "tiled_decoding": True,
        "decoding_tile_width": 768,
        "tea_cache": False,
    }
    client.generation_video = options
    client.generation_image = options
    cfg = {"guidance": 1, "width": 512, "height": 512}
    monkeypatch.setattr(client, "_gen_config", lambda *args: cfg)

    async def models(*args, **kwargs):
        return []

    monkeypatch.setattr(dt_module, "_fetch_models_async", models)

    class Captured(Exception):
        pass

    def capture(config, prompt):
        assert config["guidance"] == 4
        assert config["seed"] == 123
        assert config["loras"] == [{"file": "style.ckpt", "weight": 1}]
        assert config["tiled_decoding"] is True
        assert config["decoding_tile_width"] == 768
        assert config["tea_cache"] is False
        raise Captured()

    monkeypatch.setattr(drawthings_py, "RequestBuilder", capture)
    with pytest.raises(Captured):
        asyncio.run(client._generate("test", video, None, {"guidance": 4, "seed": 123}))
    with pytest.raises(ValueError):
        asyncio.run(client._generate("test", video, None, {"guidance": -1}))


def test_fetch_loras_filters_files_and_closes(monkeypatch):
    import asyncio
    from types import SimpleNamespace

    import drawthings_py

    from services.drawthings import _fetch_loras_async

    class Service:
        closed = False

        async def connect(self):
            pass

        async def get_models(self, refresh_cache):
            return SimpleNamespace(
                files=["a.ckpt"],
                loras=[
                    {"file": "a.ckpt", "name": "A", "version": "flux1"},
                    {"file": "b.ckpt", "name": "B", "version": "flux1"},
                ],
            )

        async def close(self):
            self.closed = True

    service = Service()
    monkeypatch.setattr(drawthings_py.DrawThings, "grpc", lambda **kwargs: service)
    assert asyncio.run(_fetch_loras_async("localhost", 7859)) == [
        {"file": "a.ckpt", "name": "A", "version": "flux1"}
    ]
    assert service.closed

    async def without_files(refresh_cache):
        return SimpleNamespace(files=[], loras=[{"file": "a.ckpt", "name": "A", "version": "flux1"}])

    service.get_models = without_files
    assert asyncio.run(_fetch_loras_async("localhost", 7859)) == [
        {"file": "a.ckpt", "name": "A", "version": "flux1"}
    ]
