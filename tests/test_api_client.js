// Run with: node --test tests/test_api_client.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function makeClient(fetchImpl) {
  const ctx = {
    console,
    fetch: fetchImpl,
    setTimeout,
    clearTimeout,
    AbortController,
    I18N: { current: () => 'zh', t: (key) => key },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'static/spa/js/api.js'), 'utf8'), ctx);
  return ctx.API;
}

function jsonResponse(data) {
  return {
    ok: true,
    status: 200,
    headers: { get: (name) => (name === 'content-type' ? 'application/json' : '') },
    json: async () => data,
  };
}

test('API GET caches list and config requests but never caches project details', async () => {
  const calls = [];
  const API = makeClient(async (url) => {
    calls.push(url);
    return jsonResponse({ url });
  });

  await API.get('/api/comics?size=100&sort=desc');
  await API.get('/api/comics?size=100&sort=desc');
  await API.get('/api/comics/c1');
  await API.get('/api/comics/c1');
  await API.get('/api/micro/w1/s1');
  await API.get('/api/micro/w1/s1');
  await API.get('/api/choices');
  await API.get('/api/choices');

  assert.deepEqual(calls, [
    '/api/comics?size=100&sort=desc',
    '/api/comics/c1',
    '/api/comics/c1',
    '/api/micro/w1/s1',
    '/api/micro/w1/s1',
    '/api/choices',
  ]);
});

test('API GET deduplicates concurrent project-list requests', async () => {
  let calls = 0;
  const API = makeClient(async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return jsonResponse({ projects: [] });
  });

  const [first, second] = await Promise.all([
    API.get('/api/novels?size=100&sort=desc'),
    API.get('/api/novels?size=100&sort=desc'),
  ]);

  assert.equal(calls, 1);
  assert.deepEqual(first, { projects: [] });
  assert.deepEqual(second, { projects: [] });
});
