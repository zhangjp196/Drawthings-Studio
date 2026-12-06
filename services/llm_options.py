"""LLM 生成参数：温度与上下文长度的校验、估算与裁剪。

这些参数属于「配置 → 实际调用」链路：
- temperature 由 build_model 写入模型默认设置，所有 Agent 调用都会使用；
- context_length 用于对话历史裁剪与长提示词截断（0 = 不限制）。
"""

import math

from i18n import L

MIN_CONTEXT_LENGTH = 512
MAX_CONTEXT_LENGTH = 2_000_000
DEFAULT_IMAGE_TOKENS = 1200  # 单张图片的保守占位（视觉模型按切片计费，统一按较高值估算）


def norm_temperature(value, lang: str = "zh") -> float | None:
    """空 = 服务端默认（None）；否则 0~2 的数值。0 是合法值，不能当作空。"""
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ValueError(L(lang, "温度需为 0 到 2 的数字", "Temperature must be a number from 0 to 2"))
    if not math.isfinite(number) or number < 0 or number > 2:
        raise ValueError(L(lang, "温度需为 0 到 2 的数字", "Temperature must be a number from 0 to 2"))
    return round(number, 3)


def norm_context_length(value, lang: str = "zh") -> int:
    """空 / 0 = 不限制；否则 512~2,000,000 的整数（tokens）。"""
    if value is None or (isinstance(value, str) and not value.strip()):
        return 0
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise ValueError(
            L(
                lang,
                f"上下文长度需为 0 或 {MIN_CONTEXT_LENGTH}~{MAX_CONTEXT_LENGTH} 的整数",
                f"Context length must be 0 or an integer from {MIN_CONTEXT_LENGTH} to {MAX_CONTEXT_LENGTH}",
            )
        )
    if number == 0:
        return 0
    if number < MIN_CONTEXT_LENGTH or number > MAX_CONTEXT_LENGTH:
        raise ValueError(
            L(
                lang,
                f"上下文长度需为 0 或 {MIN_CONTEXT_LENGTH}~{MAX_CONTEXT_LENGTH} 的整数",
                f"Context length must be 0 or an integer from {MIN_CONTEXT_LENGTH} to {MAX_CONTEXT_LENGTH}",
            )
        )
    return number


def estimate_tokens(text: str) -> int:
    """粗略估算 token：CJK 字符约 1 个 / 字，其它按 4 字符 1 个（偏保守）。"""
    if not text:
        return 0
    cjk = sum(1 for char in text if "\u3400" <= char <= "\u9fff" or "\uf900" <= char <= "\ufaff")
    return cjk + max(0, math.ceil((len(text) - cjk) / 4))


def output_reserve(context_length: int) -> int:
    """给模型输出预留的 token：约为上下文的 1/4，限制在 512~4096。"""
    if context_length <= 0:
        return 0
    return min(4096, max(512, context_length // 4))


def trim_history(items: list[dict], context_length: int, extra_tokens: int = 0) -> list[dict]:
    """按上下文预算从旧到新丢弃历史消息；当前消息与系统提示由 extra_tokens 预留。

    context_length=0 或历史本身在预算内时原样返回。至少保留最后一条历史，
    避免模型完全失去对话上下文；真正超长时由服务端继续报错。
    """
    if not context_length or not items:
        return list(items or [])
    budget = max(256, context_length - output_reserve(context_length) - max(0, extra_tokens))
    kept: list[dict] = []
    used = 0
    for item in reversed(items):
        cost = estimate_tokens(str(item.get("content") or ""))
        cost += DEFAULT_IMAGE_TOKENS * len(item.get("images") or [])
        if kept and used + cost > budget:
            break
        kept.append(item)
        used += cost
    kept.reverse()
    return kept


def clip_for_context(text: str, context_length: int, share: float = 0.25) -> str:
    """按上下文预算截断一段提示词素材（按 2 字符/token 保守估算）。

    context_length=0 时完全不改；截断时保留开头，并在末尾标注省略，
    让模型知道这是节选而不是完整内容。
    """
    if not text or not context_length or share <= 0:
        return text or ""
    limit = int(context_length * 2 * share)
    if len(text) <= limit:
        return text
    return text[: max(0, limit - 12)].rstrip() + "…（已截断）"
