// Run with: node --test tests/test_task_resilience.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

function runtime() {
  const c = { console, setTimeout, clearTimeout };
  c.window = c;
  c.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  c.cancelAnimationFrame = clearTimeout;
  c.dispatchEvent = () => {};
  vm.createContext(c);
  vm.runInContext(fs.readFileSync(path.join(root, 'static/vendor/vue.global.prod.js'), 'utf8'), c);
  Object.assign(c, {
    Vue: c.Vue,
    setInterval: () => 0,
    clearInterval: () => {},
    CustomEvent: class { constructor(type) { this.type = type; } },
    SSE: {
      onMessage: () => {}, onOpen: (fn) => { c.openHandler = fn; }, start: () => {},
      connected: false,
    },
    API: {
      post: async () => ({ job_id: 'j1' }),
      get: async () => ({ jobs: c.snapshotDone ? [{ id: 'j1', status: 'done', kind: 'chapters', title: '测试' }] : [] }),
    },
  });
  vm.runInContext(fs.readFileSync(path.join(root, 'static/spa/js/tasks.js'), 'utf8'), c);
  return c;
}

test('polling snapshot settles a task even when the final SSE event was lost', async () => {
  const c = runtime();
  const pending = c.Tasks.run('/api/comics/p/tasks', {}, {});
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(c.Tasks.store.jobs.j1, undefined);
  c.snapshotDone = true;
  await c.Tasks.refresh();
  const result = await pending;
  assert.equal(result.status, 'done');
  assert.equal(c.Tasks.store.jobs.j1.status, 'done');
});

test('reconnect callback refreshes snapshots and notifies pages', async () => {
  const c = runtime();
  c.Tasks.ensure();
  let events = 0;
  c.window.dispatchEvent = () => { events += 1; };
  c.openHandler(); // 首次连接
  c.openHandler(); // 重连
  assert.equal(events, 1);
});

test('upsert no-ops identical snapshots (avoid Vue re-render churn during SSE repeats)', async () => {
  const c = runtime();
  c.Tasks.ensure();
  await new Promise((r) => setTimeout(r, 0)); // settle 首次 refresh
  let gets = 0;
  c.API.get = async () => { gets++; return { jobs: [{ id: 'j2', status: 'done', kind: 'chapters', title: '同' }] }; };
  await c.Tasks.refresh();
  const first = c.Tasks.store.jobs.j2;
  await c.Tasks.refresh();
  assert.equal(gets, 2, 'refresh 仍应真实请求');
  assert.equal(c.Tasks.store.jobs.j2, first, '相同快照不应替换 store 对象（Vue 不重渲染）');
});

test('concurrent refresh calls share one request (in-flight dedupe)', async () => {
  const c = runtime();
  c.Tasks.ensure();
  await new Promise((r) => setTimeout(r, 0));
  let gets = 0;
  c.API.get = async () => { gets++; await new Promise((r) => setTimeout(r, 10)); return { jobs: [] }; };
  await Promise.all([c.Tasks.refresh(), c.Tasks.refresh(), c.Tasks.refresh()]);
  assert.equal(gets, 1, '并发 refresh 只应发一次 /api/tasks');
});
