"""进程内后台任务运行器 + 事件广播（与业务类型无关）。

Phase 2 起，长任务（逐章生成/规划/批量评分/单章生成、微创作对话/重跑/评分）不再绑定 HTTP 连接：

- `spawn(job_id, coro)`：把协程放到事件循环后台执行，请求立即返回 `{job_id}`；
  切页 / 刷新 / 断网都不再取消任务。
- `publish(job_id, event, data)`：任务事件广播给所有 `/api/events` 订阅者（`services/events.py` 契约不变）；
  没有订阅者时是空操作，任务照跑、状态照常落库。
- `publish_job(snapshot)`：任务状态变化广播（任务中心实时刷新）。
- `EventSink`：适配旧引擎的 `out.put((event, data))` 协议，把事件转成广播（微创作会话流使用）。

取消仍由 `services/jobs.py` 的 `JobControl`（threading.Event）负责；本模块只负责调度与广播。
进程退出时 `shutdown()` 取消所有后台任务（状态由各自的 finally 落库）。
"""

import asyncio
import json as _json
import logging
from collections import deque

from services import events as E

log = logging.getLogger("drawthings.tasks")

_subscribers: set[asyncio.Queue] = set()
_tasks: dict[str, asyncio.Task] = {}
# 预编码的 SSE 帧缓存：同一条广播只 json.dumps 一次，多个订阅者共享
# id → 帧字符串；按插入顺序淘汰，内存上限 == 2 倍事件历史窗口。
_frame_cache: dict[int, str] = {}


def _remember_frame(mid: int, frame: str) -> None:
    _frame_cache[mid] = frame
    # seq 单调递增且字典保持插入顺序：超限时从最旧帧逐个 O(1) 淘汰，
    # 不在每帧上排序整个缓存（高频生成时原实现会变成 O(n log n)）。
    limit = _EVENT_HISTORY_MAX * 2
    while len(_frame_cache) > limit:
        _frame_cache.pop(next(iter(_frame_cache)), None)


def sse_frame(msg: dict) -> str:
    """返回消息对应的 SSE 帧；同序号只序列化一次，供所有订阅连接共享。"""
    mid = int(msg.get("id", 0))
    if mid:
        hit = _frame_cache.get(mid)
        if hit is not None:
            return hit
    payload = _json.dumps(msg, ensure_ascii=False)
    frame = f"id: {mid}\ndata: {payload}\n\n" if mid else f"data: {payload}\n\n"
    if mid:
        _remember_frame(mid, frame)
    return frame


# SSE 断线重连补偿：保留最近事件，EventSource 带 Last-Event-ID 回来时可补发。
# 历史是窄窗口（2000 条），用「序号推进的环形写法」：seq 单调递增，at(i) 取第 i 号。
_EVENT_HISTORY_MAX = 2000
_event_seq = 0
_event_history: deque[dict] = deque(maxlen=_EVENT_HISTORY_MAX)
# 每个订阅者队列上限（每个 SSE 连接一个，慢连接丢弃最旧）
_QUEUE_MAX = 2000


def spawn(job_id: str, coro) -> asyncio.Task:
    """后台启动一个任务协程（不等待结果）。"""
    task = asyncio.get_running_loop().create_task(coro, name=f"job-{job_id}")
    _tasks[job_id] = task

    def _done(t: asyncio.Task) -> None:
        _tasks.pop(job_id, None)
        if t.cancelled():
            return
        exc = t.exception()
        if exc is not None:  # 任务自身已落库 error；这里只记录，避免静默丢失
            log.error("后台任务 %s 异常退出", job_id, exc_info=exc)

    task.add_done_callback(_done)
    return task


def running(job_id: str) -> bool:
    return job_id in _tasks


def active_ids() -> list[str]:
    return list(_tasks)


# ---------------- 订阅与广播 ----------------


def subscribe() -> asyncio.Queue:
    """注册一个事件队列（每个 SSE 连接一个）。"""
    q: asyncio.Queue = asyncio.Queue(maxsize=_QUEUE_MAX)
    q._tm_dropped = 0  # 本条连接被丢弃的最旧事件数（诊断/重连补偿）
    _subscribers.add(q)
    return q


def unsubscribe(q: asyncio.Queue) -> None:
    _subscribers.discard(q)


def _broadcast(msg: dict) -> None:
    global _event_seq
    _event_seq += 1
    msg = {**msg, "id": str(_event_seq)}
    _event_history.append(msg)
    sse_frame(msg)  # 预热缓存：所有订阅者省掉重复 json.dumps
    for q in tuple(_subscribers):
        try:
            q.put_nowait(msg)
        except asyncio.QueueFull:
            # 慢客户端：丢弃最旧的一条再放最新状态。不能直接丢掉新消息，
            # 否则任务结束快照也可能丢，前端会一直显示「运行中」。
            try:
                q.get_nowait()
                q._tm_dropped = getattr(q, "_tm_dropped", 0) + 1
            except asyncio.QueueEmpty:
                pass
            try:
                q.put_nowait(msg)
            except asyncio.QueueFull:
                pass


def publish(job_id: str, event: str, data: dict | None = None) -> None:
    """广播一条任务事件（event 名见 services/events.py）。"""
    _broadcast({"type": "event", "job": job_id, "event": event, "data": data or {}})


def publish_job(snapshot: dict | None) -> None:
    """广播任务快照（状态/进度变化时调用）。"""
    if snapshot:
        _broadcast({"type": "job", "job": snapshot})


def events_since(last_id: int) -> list[dict]:
    """返回 seq > last_id 的缓存事件（用于 SSE 重连补发）。

    历史是有界 deque，最多 2000 条；这里倒序收集后反转，避免整段拷贝。
    如果客户端 last_id 早于窗口起点（被裁剪），返回全部窗口内容。
    """
    out: list[dict] = []
    for msg in reversed(_event_history):
        if int(msg.get("id", 0)) <= last_id:
            break
        out.append(msg)
    out.reverse()
    return out


def last_event_id() -> int:
    return _event_seq


def event_history_len() -> int:
    return len(_event_history)


def clear_history() -> None:
    """测试用：清空历史与序号，避免跨用例污染。"""
    global _event_seq
    _event_history.clear()
    _frame_cache.clear()
    _event_seq = 0


async def shutdown() -> None:
    """进程退出：取消所有后台任务并等待其 finally 落库。"""
    tasks = list(_tasks.values())
    for t in tasks:
        t.cancel()
    if tasks:
        await asyncio.gather(*tasks, return_exceptions=True)
    _tasks.clear()
    _subscribers.clear()
    _event_history.clear()
    _frame_cache.clear()


class EventSink:
    """把 `put((event, data))` 协议适配到 SSE 广播（供微创作引擎复用，不改变其签名）。"""

    def __init__(self, job_id: str, on_event=None):
        self.job_id = job_id
        self.error = ""  # 最近一次错误文案（任务结束时用于落库）
        self.done = False
        self._on_event = on_event  # 可选：同步回调（用于把事件摘要写进任务 note）
        self._token_parts: list[str] = []
        self._token_timer = None

    def _flush_token_text(self) -> None:
        if not self._token_parts:
            return
        text = "".join(self._token_parts)
        self._token_parts.clear()
        publish(self.job_id, E.TOKEN, {"text": text})

    def _flush_tokens_later(self) -> None:
        self._token_timer = None
        self._flush_token_text()

    def flush(self) -> None:
        """立即冲刷已缓存 token（非 token 事件/任务收尾前调用，保证顺序与尾字不丢）。"""
        if self._token_timer is not None:
            self._token_timer.cancel()
            self._token_timer = None
        self._flush_token_text()

    async def put(self, item) -> None:
        event, data = item if isinstance(item, tuple) else (item, None)
        d = data or {}
        if event == E.TOKEN:
            text = str(d.get("text") or "")
            if not text:
                return
            self._token_parts.append(text)
            if self._token_timer is None:
                self._token_timer = asyncio.get_running_loop().call_later(0.03, self._flush_tokens_later)
            return
        # 任意非 token 事件前先冲刷，确保 token → tool/media/error/done 的因果顺序
        self.flush()
        if event == E.EOF:
            return
        if event in (E.ERROR, E.TOOL_ERROR):
            msg = str(d.get("message") or "")
            if msg:
                self.error = msg
        elif event == E.DONE:
            self.done = True
        publish(self.job_id, event, d)
        if self._on_event is not None:
            try:
                self._on_event(event, d)
            except Exception:  # 回调只用于展示，不影响主流程
                pass


__all__ = [
    "EventSink",
    "active_ids",
    "clear_history",
    "event_history_len",
    "events_since",
    "last_event_id",
    "publish",
    "publish_job",
    "running",
    "shutdown",
    "spawn",
    "sse_frame",
    "subscribe",
    "unsubscribe",
]
