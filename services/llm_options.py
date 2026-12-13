"""LLM 生成参数：温度与上下文长度的校验、估算与裁剪。

这些参数属于「配置 → 实际调用」链路：
- temperature 由 build_model 写入模型默认设置，所有 Agent 调用都会使用；
- context_length 用于对话历史裁剪与长提示词截断（0 = 不限制）。
"""

import math
import re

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


def context_limit_from_error(error) -> int:
    """从服务端 400 文案中解析最大上下文（如 425924 > 131044）。"""
    text = str(error or "")
    patterns = (
        r"(\d+)\s*tokens?\s*>\s*(\d+)\s*(?:maximum\s*)?context",
        r"maximum\s*context(?:\s*length)?\s*[:=]?\s*(\d+)",
        r"context\s*length\s*(?:is|:)?\s*(\d+)",
    )
    for pattern in patterns:
        match = re.search(pattern, text, re.IGNORECASE)
        if match:
            value = int(match.group(match.lastindex or 1))
            if value > 0:
                return value
    return 0


def compress_text(text: str, max_tokens: int) -> str:
    """把长提示词压到预算内：优先保留全局要求/本章摘要/人工修正等关键段。

    长段落保留首尾并标注省略；只压缩用户提示词素材，不改系统提示词里的
    输出 Schema / 规则。
    """
    text = str(text or "")
    if not text or max_tokens <= 0 or estimate_tokens(text) <= max_tokens:
        return text
    budget = max(256, int(max_tokens))
    blocks = [block.strip() for block in re.split(r"\n{2,}", text) if block.strip()]
    if not blocks:
        blocks = [text]
    priority_heads = (
        "全局要求",
        "角色设定",
        "本章主题",
        "上一章",
        "下一章",
        "上一季",
        "图生图",
        "图生视频",
        "人工补充",
        "出图模型",
        "视频模型",
    )
    high = [i for i, block in enumerate(blocks) if block.startswith(priority_heads)]
    low = [i for i in range(len(blocks)) if i not in high]
    kept: dict[int, str] = {}
    used = 0

    def take(index: int, cap: int | None = None) -> None:
        nonlocal used
        block = blocks[index]
        cost = estimate_tokens(block)
        remaining = budget - used
        if remaining <= 16:
            return
        limit = min(remaining, cap or remaining)
        if cost <= limit:
            kept[index] = block
            used += cost
            return
        if limit < 64:
            return
        # 按 token 比例换成字符预算：中文约 1 token/字，英文约 4 字符/token。
        ratio = limit / max(1, cost)
        chars = max(80, int(len(block) * ratio) - 16)
        head = int(chars * 0.7)
        tail = max(0, chars - head)
        part = block[:head].rstrip() + "\n…（上下文已自动压缩）…\n"
        if tail:
            part += block[-tail:].lstrip()
        kept[index] = part
        used += estimate_tokens(part)

    # 关键段先占预算；每段最多占一半，避免一个长段挤掉其余关键段。
    for index in high:
        take(index, max(64, budget // 2))
    for index in low:
        take(index, max(64, budget // 3))

    result = "\n\n".join(kept[i] for i in sorted(kept))
    # 极端情况下仍超预算：从低优先级尾部丢弃，直到回到预算内。
    for index in sorted(low, reverse=True):
        if estimate_tokens(result) <= budget:
            break
        kept.pop(index, None)
        result = "\n\n".join(kept[i] for i in sorted(kept))
    if estimate_tokens(result) > budget:
        chars = max(128, int(budget) - 16)
        result = result[:chars].rstrip() + "\n…（上下文已自动压缩）…"
    return result or text[: max(128, budget)] + "…（上下文已自动压缩）"
