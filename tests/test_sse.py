import asyncio
import json

import main
from services import task_manager


class _Request:
    headers = {}

    async def is_disconnected(self):
        return False


def test_sse_stream_forwards_task_events_and_heartbeat_format():
    async def scenario():
        task_manager.clear_history()
        response = await main.sse_events(_Request())
        assert response.media_type == "text/event-stream"
        iterator = response.body_iterator
        try:
            assert await anext(iterator) == "retry: 2000\n\n"
            task_manager.publish("job-1", "progress", {"current": 2})
            frame = await anext(iterator)
            assert frame.startswith("id: ")
            payload = json.loads(frame.split("data: ", 1)[1].strip())
            assert payload["type"] == "event"
            assert payload["job"] == "job-1"
            assert payload["event"] == "progress"
            assert payload["data"] == {"current": 2}
            assert payload["id"]
        finally:
            await iterator.aclose()

    asyncio.run(scenario())


def test_event_history_can_replay_after_last_event_id():
    task_manager.publish("job-replay", "progress", {"current": 1})
    latest = task_manager.events_since(0)[-1]
    assert latest["job"] == "job-replay"
    assert task_manager.events_since(int(latest["id"])) == []
