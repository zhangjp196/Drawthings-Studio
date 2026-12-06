"""Pydantic AI v2 统一 Agent 层：后端所有 LLM 调用都走这里。

- 微创作：流式对话 + generate_image / generate_video function call（SSE 推送）
- 流水线：结构化输出（篇幅 / 分章 / 剧本）与纯文本生成

所有 LLM 走 OpenAI 兼容协议（Ollama / vLLM / 云端），
base_url / api_key / model 来自用户所选的 LLMConfig。
"""

import base64
import threading
from pathlib import Path
from urllib.parse import urlparse

import httpx
import httpx2
from pydantic import BaseModel
from pydantic_ai import Agent, ModelSettings
from pydantic_ai.messages import (
    ImageUrl,
    ModelMessage,
    ModelRequest,
    ModelResponse,
    TextContent,
    TextPart,
    UserPromptPart,
)
from pydantic_ai.models import Model
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.providers.openai import OpenAIProvider

from models import LLMConfig

_LOOPBACK_HOSTS = ("127.0.0.1", "localhost", "0.0.0.0", "::1")

# 模型缓存：key = 配置 id → (签名, 模型)。复用同一模型实例即复用底层 httpx2 连接池。
_model_cache: dict[str, tuple[str, OpenAIChatModel]] = {}
_model_cache_lock = threading.Lock()
_MODEL_CACHE_MAX = 16


def _close_model_async(model) -> None:
    """后台线程里 aclose 被替换/淘汰的模型（httpx2.AsyncClient 必须在事件循环里关）。

    同步上下文没有可用 loop，起守护线程 asyncio.run 关闭连接池。每次编辑配置
    （签名变化替换旧实例）或缓存满滚动淘汰都会触发；不做的话每一条都泄漏
    一份 keep-alive 连接池。
    """

    def _run():
        try:
            import asyncio

            asyncio.run(model.provider.http_client.aclose())
        except Exception:
            pass

    threading.Thread(target=_run, daemon=True).start()


def _model_signature(cfg: LLMConfig) -> str:
    """模型配置签名：任一字段变化即视为需要重建。"""
    return "|".join(
        str(getattr(cfg, k, None) or "")
        for k in ("base_url", "api_key", "model", "thinking", "thinking_param", "temperature")
    )


def _is_openai_host(host: str) -> bool:
    """是否为 OpenAI 官方 / Azure 端点（决定 auto 模式下用哪种思考参数）。"""
    host = (host or "").lower()
    return host == "api.openai.com" or host.endswith(".openai.com") or host.endswith(".openai.azure.com")


def _thinking_settings(cfg: LLMConfig) -> ModelSettings | None:
    """按「深度思考」配置构造模型设置。default/未设置 → None（不传）。

    发送方式（thinking_param）：
    - auto：OpenAI 官方/Azure → reasoning_effort；其它（本地 vLLM/Ollama/云端兼容）→ enable_thinking；
    - reasoning_effort：OpenAI 标准参数（经 pydantic-ai 统一 thinking 映射为 reasoning_effort）；
    - enable_thinking：作为 extra_body 发送 enable_thinking 与 chat_template_kwargs.enable_thinking
      （覆盖 Ollama / DashScope 的顶层开关与 vLLM 的 chat_template_kwargs）。
    """
    level = (getattr(cfg, "thinking", "default") or "default").lower()
    if level not in ("yes", "no"):
        return None
    on = level == "yes"
    method = (getattr(cfg, "thinking_param", "auto") or "auto").lower()
    if method not in ("reasoning_effort", "enable_thinking"):
        host = (urlparse(cfg.base_url or "").hostname or "").lower()
        method = "reasoning_effort" if _is_openai_host(host) else "enable_thinking"
    if method == "reasoning_effort":
        return ModelSettings(thinking=on)
    return ModelSettings(extra_body={"enable_thinking": on, "chat_template_kwargs": {"enable_thinking": on}})


def make_httpx_client(base_url: str, timeout: float = 120.0) -> httpx.Client:
    """构造 httpx 客户端：本地回环端点（Ollama/vLLM/Draw Things）直连，
    不走系统代理（系统代理常把 127.* 转发到远端导致 502）；
    云端端点保留系统代理设置。"""
    host = (urlparse(base_url or "").hostname or "").lower()
    return httpx.Client(timeout=timeout, trust_env=host not in _LOOPBACK_HOSTS)


def llm_model_settings(cfg: LLMConfig) -> ModelSettings | None:
    """把配置里的温度与深度思考合并为模型默认设置（None = 全部沿用服务端默认）。"""
    settings = dict(_thinking_settings(cfg) or {})
    temperature = getattr(cfg, "temperature", None)
    if temperature is not None:
        settings["temperature"] = float(temperature)
    return ModelSettings(**settings) if settings else None


def build_model(cfg: LLMConfig) -> OpenAIChatModel:
    """由 LLMConfig 构造 Pydantic AI 模型（OpenAI 兼容协议）。

    本地回环端点直连、不走系统代理（系统代理常把 127.* 转发到远端导致 502）；
    云端端点保留系统代理设置。

    深度思考（thinking）：
    - default：不传该参数，交给模型/服务端默认行为；
    - yes/no：按 thinking_param 选择发送方式（reasoning_effort 或 enable_thinking，见 _thinking_settings）。

    性能：同一配置（含 base_url/api_key/model/思考参数）复用同一模型实例，
    从而复用底层 httpx2 连接池（keep-alive），避免每次调用重新建连/握手；
    配置任一字段变化（签名不同）即重建。
    """
    cid = str(getattr(cfg, "id", "") or "")
    sig = _model_signature(cfg)
    if cid:
        with _model_cache_lock:
            hit = _model_cache.get(cid)
            if hit and hit[0] == sig:
                return hit[1]
    host = (urlparse(cfg.base_url or "").hostname or "").lower()
    provider = OpenAIProvider(
        base_url=cfg.base_url,
        api_key=cfg.api_key or "sk-local",
        # openai 3.x 基于 httpx2，pydantic-ai 也把 httpx 客户端视为 legacy；
        # 这里传 httpx2.AsyncClient 以使用官方推荐客户端（不再有迁移告警）。
        http_client=httpx2.AsyncClient(timeout=600.0, trust_env=host not in _LOOPBACK_HOSTS),
    )
    model = OpenAIChatModel(cfg.model, provider=provider, settings=llm_model_settings(cfg))
    if cid:
        with _model_cache_lock:
            if len(_model_cache) >= _MODEL_CACHE_MAX:
                for old_model in _model_cache.values():
                    _close_model_async(old_model[1])  # 淘汰即关闭，别把连接池留在内存
                _model_cache.clear()  # 配置数量很少；兜底防无限增长
            old = _model_cache.get(cid)
            if old and old[0] != sig:
                _close_model_async(old[1])  # 配置已改：旧实例的连接池同样要关
            _model_cache[cid] = (sig, model)
    return model


def supports_vision(cfg: LLMConfig) -> bool:
    """该 LLM 配置是否支持图片输入（视觉）。未勾选时调用方应跳过附图 / 禁用看图类功能。"""
    return str(getattr(cfg, "supports_vision", "") or "").lower() == "yes"


def image_data_uri(path: str) -> str:
    """本地图片 -> data URI（供多模态入图）。

    生成分辨率最高 4096，原样 base64 可到 ~13MB：喂给 LLM 慢、贵，且常被
    OpenAI 协议服务端 413 拒掉（这些都是提示词/评分用的**提示图**，不是最终产物）。
    这里把超过最长边 1024 的静图压成 JPEG(q85，约 100–200KB)；GIF 动图与
    极小图保持原样（避免动图被拍平 / 无谓转码）。
    """
    p = Path(path)
    suffix = p.suffix.lstrip(".").lower() or "png"
    try:
        import io as _io

        from PIL import Image

        with Image.open(p) as im:
            if im.format != "GIF" and max(im.size) > 1024:
                im = im.convert("RGB")
                im.thumbnail((1024, 1024))
                buf = _io.BytesIO()
                im.save(buf, format="JPEG", quality=85)
                data = base64.b64encode(buf.getvalue()).decode()
                return f"data:image/jpeg;base64,{data}"
    except Exception:
        pass  # 读不了（损坏/非图片）→ 原样读取，由调用方/模型端兜底
    data = base64.b64encode(p.read_bytes()).decode()
    return f"data:image/{suffix};base64,{data}"


def user_prompt(text: str, image_paths: list[str] | None = None) -> str | list:
    """用户消息内容：纯文本，或 文本 + 本地图片（转 data URI 的 ImageUrl，多模态入图）。"""
    urls = [image_data_uri(p) for p in (image_paths or []) if Path(p).exists()]
    if not urls:
        return text
    parts: list = []
    if text:
        parts.append(TextContent(content=text))
    parts.extend(ImageUrl(url=u) for u in urls)
    return parts


def to_message_history(items: list[dict]) -> list[ModelMessage]:
    """[{role, content, images?}] 历史 -> Pydantic AI 消息（images = 本地图片路径列表）。"""
    history: list[ModelMessage] = []
    for m in items or []:
        content = (m.get("content") or "").strip()
        images = m.get("images") or []
        if not content and not images:
            continue
        if m.get("role") == "user":
            history.append(ModelRequest(parts=[UserPromptPart(content=user_prompt(content, images))]))
        elif m.get("role") == "assistant":
            history.append(ModelResponse(parts=[TextPart(content=content)]))
    return history


# ---------------- 流水线结构化输出 ----------------
class SeasonArcOut(BaseModel):
    """季/集大纲：作品标题 + 本季名（篇章名，如「赛亚人篇」）+ 本季故事大纲 + 关键剧情节点。

    title：作品标题（仅当项目尚未命名时采用）+ 季名；
    arc：四段式（开端/发展/高潮/结局）的故事路线；
    beats：3-6 条本季关键剧情节点（起承转合/爽点节拍），供分章时逐章落位。"""

    title: str = ""
    arc: str = ""
    beats: list[str] = []


class CharacterOut(BaseModel):
    """单个角色设定（名字 + 形象/性格描述）。"""

    name: str = ""
    description: str = ""


class CharsOut(BaseModel):
    """企划步骤 2：角色设定（多个角色，供后续各章保持一致）。"""

    characters: list[CharacterOut] = []


class CharDescOut(BaseModel):
    """单个角色的形象/性格描述（可结合参考图生成）。"""

    description: str = ""


class ChapterOut(BaseModel):
    title: str
    scene: str
    seconds: int = 0  # 预留字段（当前不使用）：短剧时长默认 0 = 跟随配置/预设上限，由用户手动设置。漫画忽略。


class ChapterCount(BaseModel):
    """先定总章数（供逐章规划：先定 N 再逐章规划 1..N）。"""

    count: int = 0


class ImportChapterOut(BaseModel):
    """文档导入拆章：单章标题 + 剧情摘要（正文内容保留在原文中，不重复生成）。"""

    title: str = ""
    summary: str = ""


class ImportOut(BaseModel):
    """文档导入拆章结果（一次解析可能产出多章）。"""

    chapters: list[ImportChapterOut] = []


class ScriptOut(BaseModel):
    """阶段 4：单章剧本 + 提示词（分辨率统一按总体设定，不由智能体决定）。
    seconds：预留字段（当前不使用；时长由用户在界面手动设置，0=跟随配置/预设上限）。漫画忽略。"""

    description: str
    prompt: str
    seconds: int = 0


class ScoreOut(BaseModel):
    """自动评分：单章生成画面按 0–100 打分（分数 + 一句话评语）。"""

    score: int = 0
    note: str = ""


def make_agent(model: Model, system: str, output_type: type = str) -> Agent:
    """构造单用途 Agent（系统提示词 + 输出类型）。"""
    return Agent(model, instructions=system, output_type=output_type)
