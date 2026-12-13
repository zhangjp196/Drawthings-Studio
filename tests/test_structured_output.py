import asyncio
from types import SimpleNamespace

import pytest
from pydantic import BaseModel
from pydantic_ai.exceptions import UnexpectedModelBehavior

from services.agent import _StructuredAgent


class Item(BaseModel):
    title: str
    scene: str


class _Primary:
    def __init__(self, error):
        self.error = error

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def run(self, *args, **kwargs):
        raise self.error


class _Fallback:
    def __init__(self, text):
        self.text = text

    async def run(self, *args, **kwargs):
        return SimpleNamespace(output=self.text)


def agent(text, error=None):
    return _StructuredAgent(
        _Primary(error or UnexpectedModelBehavior("Exceeded maximum output retries (2)")),
        _Fallback(text),
        Item,
    )


def test_json_fallback_accepts_fences_and_trailing_explanation():
    result = asyncio.run(
        agent('```json\n{"title": "第一章", "scene": "开端"}\n```\n说明：已按要求输出。').run("prompt")
    )
    assert result.output == Item(title="第一章", scene="开端")


def test_json_fallback_strips_leading_prose():
    result = asyncio.run(agent('好的，结果如下：{"title": "第二章", "scene": "发展"} 谢谢').run("prompt"))
    assert result.output.title == "第二章"


def test_invalid_fallback_raises_with_original_error():
    with pytest.raises(UnexpectedModelBehavior) as error:
        asyncio.run(agent("完全不是 JSON").run("prompt"))
    assert "自动重试 6 次" in str(error.value)


def test_json_repair_handles_trailing_comma_and_raw_newlines():
    text = '{"title": "第三章",\n "scene": "第一行\n第二行",}'
    result = asyncio.run(agent(text).run("prompt"))
    assert result.output.title == "第三章"
    assert "第一行\n第二行" in result.output.scene


def test_json_repair_closes_truncated_output():
    text = '{"title": "第四章", "scene": "尚未结束的句子'
    result = asyncio.run(agent(text).run("prompt"))
    assert result.output.title == "第四章"
    assert result.output.scene == "尚未结束的句子"


def test_json_repair_normalizes_smart_quotes():
    text = "{\u201ctitle\u201d: \u201c第五章\u201d, \u201cscene\u201d: \u201c转折\u201d}"
    result = asyncio.run(agent(text).run("prompt"))
    assert result.output.title == "第五章"


class _RepairFallback:
    def __init__(self):
        self.calls = 0

    async def run(self, *args, **kwargs):
        self.calls += 1
        if self.calls == 1:
            return SimpleNamespace(output="不是 JSON")
        return SimpleNamespace(output='{"title": "修复后", "scene": "模型重写"}')


def test_model_repair_is_requested_once_after_local_repair_fails():
    fallback = _RepairFallback()
    wrapper = _StructuredAgent(_Primary(UnexpectedModelBehavior("retry")), fallback, Item)
    result = asyncio.run(wrapper.run("prompt"))
    assert result.output == Item(title="修复后", scene="模型重写")
    assert fallback.calls == 2


def test_local_engine_400_also_uses_fresh_json_fallback():
    from pydantic_ai.exceptions import ModelHTTPError

    error = ModelHTTPError(400, "qwen", {"message": "Model output contains an unrecoverable tool call"})
    result = asyncio.run(agent('{"title": "第六章", "scene": "回到起点"}', error).run("prompt"))
    assert result.output.title == "第六章"


def test_non_400_http_errors_are_not_masked():
    from pydantic_ai.exceptions import ModelHTTPError

    with pytest.raises(ModelHTTPError):
        asyncio.run(agent("{}", ModelHTTPError(500, "qwen", "server error")).run("prompt"))


class _PartialFallback:
    def __init__(self):
        self.calls = 0
        self.prompts = []

    async def run(self, prompt, **kwargs):
        self.calls += 1
        self.prompts.append(prompt)
        if self.calls == 1:
            return SimpleNamespace(output='{"description": "已有描述"}')
        return SimpleNamespace(output='{"title": "补全标题", "scene": "补全场景"}')


def test_missing_fields_are_requested_and_merged():
    fallback = _PartialFallback()
    wrapper = _StructuredAgent(_Primary(UnexpectedModelBehavior("retry")), fallback, Item)
    result = asyncio.run(wrapper.run("原始要求"))
    assert result.output == Item(title="补全标题", scene="补全场景")
    assert fallback.calls == 2
    assert "title" in fallback.prompts[1]
    assert "scene" in fallback.prompts[1]


def test_missing_prompt_is_filled_without_losing_description():
    from services.pipeline_comic import _ScriptWithOptions

    class _ScriptFallback:
        def __init__(self):
            self.calls = 0

        async def run(self, prompt, **kwargs):
            self.calls += 1
            if self.calls == 1:
                return SimpleNamespace(output='{"description": "画面描述"}')
            return SimpleNamespace(output='{"prompt": "image prompt"}')

    fallback = _ScriptFallback()
    wrapper = _StructuredAgent(_Primary(UnexpectedModelBehavior("retry")), fallback, _ScriptWithOptions)
    result = asyncio.run(wrapper.run("写剧本"))
    assert result.output.description == "画面描述"
    assert result.output.prompt == "image prompt"


def test_context_too_long_compresses_prompt_before_json_fallback():
    from pydantic_ai.exceptions import ModelHTTPError

    class _Capture:
        def __init__(self):
            self.prompts = []

        async def run(self, prompt, **kwargs):
            self.prompts.append(str(prompt))
            return SimpleNamespace(output='{"title": "压缩后", "scene": "继续"}')

    capture = _Capture()
    error = ModelHTTPError(400, "qwen", "Prompt is too long: 425924 tokens > 1000 maximum context length")
    wrapper = _StructuredAgent(_Primary(error), capture, Item)
    result = asyncio.run(wrapper.run("全局要求：保持风格\n\n" + "很长的剧情。" * 2000))
    assert result.output.title == "压缩后"
    assert capture.prompts
    assert len(capture.prompts[0]) < 2000
    assert "上下文已自动压缩" in capture.prompts[0]
