// Run with: node --test tests/test_sse_client.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

test('SSE client forwards task messages, ignores ping and tracks connection', () => {
  const sources = [];
  class FakeEventSource {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSED = 2;
    constructor(url) { this.url = url; this.readyState = 0; sources.push(this); }
    close() { this.readyState = 2; }
  }
  const ctx = { console, EventSource: FakeEventSource, setInterval: () => 0, clearInterval: () => {}, setTimeout, clearTimeout };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../static/spa/js/sse.js'), 'utf8'), ctx);

  const received = [];
  ctx.SSE.onMessage((msg) => received.push(msg));
  ctx.SSE.start();
  assert.equal(sources[0].url, '/api/events');
  assert.equal(ctx.SSE.connected, false);
  sources[0].onopen();
  assert.equal(ctx.SSE.connected, true);
  sources[0].onmessage({ data: JSON.stringify({ type: 'ping' }) });
  sources[0].onmessage({ data: JSON.stringify({ type: 'job', job: { id: 'j1', status: 'done' } }) });
  assert.deepEqual(JSON.parse(JSON.stringify(received)), [{ type: 'job', job: { id: 'j1', status: 'done' } }]);
});

test('SSE client dispatches close on error and re-fires open on reconnect', () => {
  const sources = [];
  class FakeEventSource {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSED = 2;
    constructor(url) { this.url = url; this.readyState = 0; sources.push(this); }
    close() { this.readyState = 2; }
  }
  const ctx = { console, EventSource: FakeEventSource, setInterval: () => 0, clearInterval: () => {}, setTimeout, clearTimeout };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../static/spa/js/sse.js'), 'utf8'), ctx);

  let closes = 0;
  let opens = 0;
  ctx.SSE.onClose(() => { closes += 1; });
  ctx.SSE.onOpen(() => { opens += 1; });
  ctx.SSE.start();
  sources[0].onopen();
  assert.equal(opens, 1);
  assert.equal(ctx.SSE.connected, true);
  sources[0].onerror();  // 断线 → close 事件驱动状态（不再靠轮询）
  assert.equal(closes, 1);
  assert.equal(ctx.SSE.connected, false);
  sources[0].onopen();  // EventSource 自动重连成功 → 再次 open
  assert.equal(opens, 2);
  assert.equal(ctx.SSE.connected, true);
});

test('hidden tab pauses EventSource; returning to foreground reconnects and fires open', () => {
  const sources = [];
  class FakeEventSource {
    static CONNECTING = 0; static OPEN = 1; static CLOSED = 2;
    constructor(url) { this.url = url; this.readyState = 0; sources.push(this); }
    close() { this.readyState = 2; }
  }
  const listeners = {};
  const doc = { hidden: false, addEventListener: (ev, fn) => { listeners[ev] = fn; } };
  const ctx = { console, EventSource: FakeEventSource, document: doc, setInterval: () => 0, clearInterval: () => {}, setTimeout, clearTimeout };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../static/spa/js/sse.js'), 'utf8'), ctx);
  let opens = 0;
  ctx.SSE.onOpen(() => { opens += 1; });
  ctx.SSE.start();
  sources[0].onopen();
  assert.equal(opens, 1);
  assert.equal(ctx.SSE.connected, true);
  // 后台标签页：主动断开，不再保持连接
  doc.hidden = true;
  listeners.visibilitychange();
  assert.equal(sources[0].readyState, 2);
  assert.equal(ctx.SSE.connected, false);
  // 回到前台：立即重新建连
  doc.hidden = false;
  listeners.visibilitychange();
  assert.equal(sources.length, 2);
  sources[1].onopen();
  assert.equal(opens, 2);
  assert.equal(ctx.SSE.connected, true);
});
