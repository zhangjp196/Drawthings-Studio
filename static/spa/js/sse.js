// SSE 事件总线（单向服务端推送）：EventSource 原生自动重连 + 心跳 + 重连通知。
// 服务端 /api/events：data 为 {"type":"job"|"event"|"ping"}；每 15s 一条 ping。
// 用法：SSE.start() / SSE.onMessage(fn) / SSE.onOpen(fn) / SSE.onClose(fn) / SSE.connected
//
// 稳定性要点：
// - 指数退避重连（2s→4s→…封顶 30s）：长时间断网不再每 2 秒打一次服务端；
// - 页面隐藏（后台标签页）时主动断开，回到前台立刻重连，减少后台连接与耗电；
//   期间任务照常在服务端后台运行（切页/刷新不中断），重连后由 tasks.js 拉快照补齐；
// - 45s 无消息判定半开连接（休眠唤醒/网络切换），主动重建；
// - 每次 open 重置退避；多订阅者不互相影响。
window.SSE = (function () {
  let source = null;
  let ready = false;
  let lastSeen = 0;
  let watchdog = null;
  let reconnectTimer = null;
  let backoff = 2000;
  let started = false;
  let hiddenPaused = false;
  const handlers = new Set();
  const openHandlers = new Set();
  const closeHandlers = new Set();
  const STALE_MS = 45000;
  const BACKOFF_MAX = 30000;

  function isHidden() {
    try { return typeof document !== 'undefined' && !!document.hidden; } catch (e) { return false; }
  }

  function dispatchOpen() {
    openHandlers.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
  }

  function dispatchClose() {
    closeHandlers.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
  }

  function stopWatchdog() {
    if (watchdog) { clearInterval(watchdog); watchdog = null; }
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

  function scheduleReconnect() {
    if (reconnectTimer) return;
    const delay = backoff;
    backoff = Math.min(BACKOFF_MAX, Math.round(backoff * 1.6));
    reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, delay);
  }

  function closeSource() {
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    if (source) {
      try { source.close(); } catch (e) { /* 已关闭 */ }
      source = null;
    }
    ready = false;
    stopWatchdog();
  }

  function connect() {
    if (hiddenPaused) return;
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
      backoff = 2000;   // 连接成功：重置退避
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

  function onVisibility() {
    if (!started) return;
    if (isHidden()) {
      // 后台标签页：主动断开，避免无效连接/重连风暴（任务在服务端继续跑）
      hiddenPaused = true;
      const wasReady = ready;
      closeSource();
      if (wasReady) dispatchClose();
    } else if (hiddenPaused) {
      // 回到前台：立即重连（不用等退避），并让订阅者知道该刷新快照
      hiddenPaused = false;
      backoff = 2000;
      connect();
    }
  }

  try {
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', onVisibility);
    }
  } catch (e) { /* 无 DOM 环境 */ }

  return {
    start() {
      started = true;
      if (isHidden()) { hiddenPaused = true; return; }
      connect();
    },
    stop() {
      started = false;
      closeSource();
    },
    onMessage(fn) { handlers.add(fn); return () => handlers.delete(fn); },
    onOpen(fn) { openHandlers.add(fn); return () => openHandlers.delete(fn); },
    onClose(fn) { closeHandlers.add(fn); return () => closeHandlers.delete(fn); },
    get connected() {
      return ready && Date.now() - lastSeen < STALE_MS;
    },
    get retryDelay() { return backoff; },
  };
})();
