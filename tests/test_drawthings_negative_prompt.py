"""Verify negative prompts reach real SDK gRPC serialization, including retries."""

from pathlib import Path
from types import SimpleNamespace

import pytest
from drawthings_py import Configs, DrawThings, RequestBuilder
from drawthings_py.generated.dt_grpc.image_service import ImageGenerationRequest
from drawthings_py.request_builder import build_grpc_message

from services import drawthings


class _Result:
    def __len__(self):
        return 1

    def __getitem__(self, _index):
        return self

    def to_file(self, path):
        Path(path).write_bytes(b"image")

    def to_video(self, path, fps):
        Path(path).write_bytes(b"video")


@pytest.fixture
def client(tmp_path, monkeypatch):
    cfg = SimpleNamespace(base_url="localhost", model_image="image.ckpt", model_video="ltx.ckpt")
    client = drawthings.DrawThingsClient(cfg, tmp_path)
    monkeypatch.setattr(client, "_gen_config", lambda model, video: Configs.from_preset("ltx_2_3_distilled"))

    async def models(*args, **kwargs):
        return []

    async def port_open():
        return True

    monkeypatch.setattr(drawthings, "_fetch_models_async", models)
    monkeypatch.setattr(client, "_port_open", port_open)
    monkeypatch.setattr(drawthings, "ensure_ffmpeg_on_path", lambda: "ffmpeg")
    monkeypatch.setattr(client, "_remux_if_av_desynced", lambda *args: None)
    return client


def _service(monkeypatch, fail_first=False):
    requests = []

    class Service:
        async def connect(self):
            pass

        async def close(self):
            pass

        async def generate(self, builder):
            message, _ = build_grpc_message(builder)
            decoded = ImageGenerationRequest().parse(bytes(message))
            requests.append((decoded, builder.config["num_frames"]))
            if fail_first and len(requests) == 1:
                raise RuntimeError("No images received from server")
            return _Result()

    monkeypatch.setattr(DrawThings, "grpc", lambda **kwargs: Service())
    return requests


@pytest.mark.parametrize("negative", ["模糊, bad hands", "", None])
def test_image_serializes_negative_prompt(client, monkeypatch, negative):
    requests = _service(monkeypatch)
    client.generate_image("positive", params={"negative_prompt": negative})
    assert requests[0][0].prompt == "positive"
    assert requests[0][0].negative_prompt == (negative or "")


def test_reference_failure_preserves_negative_prompt(client, monkeypatch, tmp_path):
    requests = _service(monkeypatch)
    client.ref_image = True
    client.generate_image(
        "positive", ref_path=str(tmp_path / "missing.png"), params={"negative_prompt": "blur"}
    )
    assert requests[0][0].negative_prompt == "blur"


def test_video_fewer_frames_retry_serializes_negative_prompt(client, monkeypatch, tmp_path):
    requests = _service(monkeypatch, fail_first=True)
    # Exercise both initial and retry reference-image fallback branches.
    image = tmp_path / "invalid.png"
    image.write_bytes(b"invalid")
    client.ref_video = True
    monkeypatch.setattr(drawthings, "extract_last_frame", lambda _: str(image))
    monkeypatch.setattr(
        RequestBuilder, "init_image", lambda *args: (_ for _ in ()).throw(ValueError("invalid"))
    )
    client.generate_video(
        "positive", ref_video_path="previous.mp4", params={"negative_prompt": "模糊, blur", "num_frames": 81}
    )
    assert [r.prompt for r, _ in requests] == ["positive", "positive"]
    assert [r.negative_prompt for r, _ in requests] == ["模糊, blur", "模糊, blur"]
    assert requests[1][1] < requests[0][1]
