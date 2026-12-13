// SSE 事件总线（单向服务端推送）：EventSource 原生自动重连 + 心跳 + 重连通知。
// 服务端 /api/events：data 为 {"type":"job"|"event"|"ping"}；每 15s 一条 ping。
// 用法：SSE.start() / SSE.onMessage(fn) / SSE.onOpen(fn) / SSE.onClose(fn) / SSE.connected
window.SSE = (function () {
  let source = null;
  let ready = false;
  let lastSeen = 0;
  let watchdog = null;
  let reconnectTimer = null;
  const handlers = new Set();
  const openHandlers = new Set();
  const closeHandlers = new Set();
  const STALE_MS = 45000;

  function dispatchOpen() {
    openHandlers.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
  }

  function dispatchClose() {
    closeHandlers.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
  }

  function startWatchdog() {
    stopWatchdog();
    watchdog = setInterval(() => {
      if (!ready) return;
      if (Date.now() - lastSeen > STALE_MS) {
        // 半开连接（休眠唤醒 / 网络切换）：浏览器不一定及时触发 error，主动重建
        try { source.close(); } catch (e) { /* 已关闭 */ }
        source = null;
        ready = false;
        dispatchClose();
        scheduleReconnect();
      }
    }, 15000);
  }

  function stopWatchdog() {
    if (watchdog) { clearInterval(watchdog); watchdog = null; }
  }

  function scheduleReconnect() {
    if (reconnectTimer) return;
    reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, 2000);
  }

  function connect() {
    if (source && (source.readyState === EventSource.CONNECTING || source.readyState === EventSource.OPEN)) return;
    try {
      source = new EventSource('/api/events');
    } catch (e) {
      ready = false;
      scheduleReconnect();
      return;
    }
    source.onopen = () => {
      ready = true;
      lastSeen = Date.now();
      startWatchdog();
      dispatchOpen();
    };
    source.onmessage = (ev) => {
      lastSeen = Date.now();
      let msg = null;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.type === 'ping') return;
      handlers.forEach((fn) => { try { fn(msg); } catch (e) { console.error(e); } });
    };
    source.onerror = () => {
      ready = false;
      dispatchClose();
      // EventSource 会按服务端 retry 自动重连；这里只同步状态，
      // 若浏览器不再重试（关闭/不可恢复错误）由 watchdog + schedule 兜底。
      if (source && source.readyState === EventSource.CLOSED) {
        source = null;
        scheduleReconnect();
      }
    };
  }

  return {
    start() { connect(); },
    onMessage(fn) { handlers.add(fn); return () => handlers.delete(fn); },
    onOpen(fn) { openHandlers.add(fn); return () => openHandlers.delete(fn); },
    onClose(fn) { closeHandlers.add(fn); return () => closeHandlers.delete(fn); },
    get connected() {
      return ready && Date.now() - lastSeen < STALE_MS;
    },
  };
})();
