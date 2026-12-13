from services.llm_options import compress_text, context_limit_from_error, estimate_tokens


def test_context_limit_parser_reads_lm_studio_error():
    error = "Prompt is too long: 425924 tokens > 131044 maximum context length"
    assert context_limit_from_error(error) == 131044
    assert context_limit_from_error("maximum context length: 8192") == 8192
    assert context_limit_from_error("plain error") == 0


def test_compress_text_keeps_priority_sections_and_marks_omission():
    text = (
        "全局要求（风格 + 务必遵循的要点）：保持统一画风\n\n"
        + "上一章："
        + "很长的剧情描述。" * 500
        + "\n\n"
        + "本章主题摘要：主角做出选择\n\n"
        + "人工补充修正要求：不要出现水印"
    )
    compressed = compress_text(text, 200)
    assert estimate_tokens(compressed) <= 260
    assert "全局要求" in compressed
    assert "本章主题摘要" in compressed
    assert "上下文已自动压缩" in compressed


def test_compress_text_is_noop_when_within_budget():
    text = "全局要求：短提示词"
    assert compress_text(text, 1000) == text
