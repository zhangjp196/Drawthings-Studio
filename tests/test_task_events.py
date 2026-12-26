"""task_manager 事件契约测试：spawn/publish/publish_job/subscribe/重连补发。

纯内存 asyncio，无 DB / 无 LLM：锁住「路由只建 job、任务后台跑、事件广播」
契约的调度与广播部分（业务协程本身在各自 pipeline 测试中覆盖）。
"""

import asyncio

from services import events as E
from services import task_manager as tm


def test_spawn_publishes_events_to_subscribers():
    async def main():
        q = tm.subscribe()

        async def job():
            tm.publish("j1", E.PROGRESS, {"current": 1, "total": 2})
            tm.publish_job({"id": "j1", "status": "running"})
            tm.publish("j1", E.DONE)

        await tm.spawn("j1", job())

        msgs = []
        while not q.empty():
            msgs.append(q.get_nowait())
        tm.unsubscribe(q)

        assert [m.get("event") for m in msgs[:2]] == [E.PROGRESS, None]
        assert msgs[0]["type"] == "event" and msgs[0]["job"] == "j1"
        assert msgs[1]["type"] == "job" and msgs[1]["job"]["status"] == "running"
        assert msgs[2]["event"] == E.DONE
        assert all("id" in m for m in msgs)  # 序号：EventSource Last-Event-ID 重连补发用

    asyncio.run(main())


def test_events_since_replays_history_after_reconnect():
    async def main():
        async def job():
            tm.publish("j2", E.TOKEN, {"text": "hi"})

        await tm.spawn("j2", job())

    asyncio.run(main())
    before = len(tm._event_history)
    replay = tm.events_since(0)
    assert len(replay) >= before  # 缓存含刚发布的事件（seq 递增）
    ids = [int(m["id"]) for m in replay]
    assert ids == sorted(ids)  # 按序号升序补发


def test_events_since_is_a_bounded_ring_and_stays_ordered():
    """历史窗口有界（2000）：超出后旧事件被裁剪，补发仍按序号升序且不重复。"""
    tm.clear_history()
    try:
        for i in range(tm._EVENT_HISTORY_MAX + 50):
            tm.publish("job-ring", E.PROGRESS, {"current": i})
        replay = tm.events_since(0)
        assert len(replay) == tm._EVENT_HISTORY_MAX
        ids = [int(m["id"]) for m in replay]
        assert ids == sorted(ids) and len(set(ids)) == len(ids)
        # 从中间序号补发：只回传更大的
        mid = ids[len(ids) // 2]
        tail = tm.events_since(mid)
        assert tail and all(int(m["id"]) > mid for m in tail)
        assert tm.events_since(ids[-1]) == []
    finally:
        tm.clear_history()


def test_slow_subscriber_drops_oldest_and_keeps_latest_job_snapshot():
    """慢连接：队列满时丢最旧的一条，不丢最新 job 快照（前端靠它收尾）。"""
    q = tm.subscribe()
    try:
        for i in range(tm._QUEUE_MAX + 5):
            tm.publish("job-slow", E.TOKEN, {"text": str(i)})
        tm.publish_job({"id": "job-slow", "status": "done"})
        assert q.qsize() == tm._QUEUE_MAX
        assert getattr(q, "_tm_dropped", 0) >= 5
        # 队列末尾必须是最新 job 快照
        last = None
        while not q.empty():
            last = q.get_nowait()
        assert last["type"] == "job" and last["job"]["status"] == "done"
    finally:
        tm.unsubscribe(q)
