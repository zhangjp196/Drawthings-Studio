import asyncio

import httpx2
from httpx2 import HTTPStatusError, TimeoutException, TransportError
from pydantic_ai.retries import AsyncHTTPX2TenacityTransport, RetryConfig
from tenacity import retry_if_exception_type, stop_after_attempt, wait_none

from services.agent import _retryable_response


def _client(handler, attempts=2):
    transport = AsyncHTTPX2TenacityTransport(
        RetryConfig(
            retry=retry_if_exception_type((HTTPStatusError, TimeoutException, TransportError)),
            wait=wait_none(),
            stop=stop_after_attempt(attempts),
            reraise=True,
        ),
        wrapped=httpx2.MockTransport(handler),
        validate_response=_retryable_response,
    )
    return httpx2.AsyncClient(transport=transport)


def test_retries_429_and_5xx_then_succeeds():
    calls = []

    def handler(request):
        calls.append(request.url.path)
        if len(calls) == 1:
            return httpx2.Response(429, request=request)
        if len(calls) == 2:
            return httpx2.Response(503, request=request)
        return httpx2.Response(200, json={"ok": True}, request=request)

    async def scenario():
        async with _client(handler, attempts=3) as client:
            response = await client.get("http://llm.local/v1/chat/completions")
            assert response.status_code == 200
            assert response.json() == {"ok": True}

    asyncio.run(scenario())
    assert len(calls) == 3


def test_does_not_retry_400():
    calls = []

    def handler(request):
        calls.append(1)
        return httpx2.Response(400, request=request)

    async def scenario():
        async with _client(handler) as client:
            response = await client.post("http://llm.local/v1/chat/completions")
            assert response.status_code == 400

    asyncio.run(scenario())
    assert len(calls) == 1
