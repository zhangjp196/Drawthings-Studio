// Run with: node --test tests/test_sheet.js
// studio sheet 抽屉落地锁：8 模式模板可编译 / 各保存流走对路由与字段 / Esc 关闭 / 空态守卫。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
// vm 上下文里的对象与主 realm 原型不同：deepStrictEqual 会误判，统一 JSON 归一后比较。
const eq = (a, b) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b);

function harness() {
  const ctx = { console };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('static/vendor/vue.global.prod.js'), ctx);
  // 与 router.js 相同：把 Vue 组合式 API 暴露为全局，视图脚本按裸名使用。
  for (const k of ['ref', 'reactive', 'computed', 'watch', 'onMounted', 'onBeforeUnmount', 'nextTick']) ctx[k] = ctx.Vue[k];
  ctx.I18N = { t: (k) => k };
  ctx.ElementPlus = { ElMessage: { success: () => {}, error: () => {} } };
  const calls = { api: [] };
  const rec = (m, u, b) => calls.api.push(b === undefined ? [m, u] : [m, u, b]);
  ctx.API = {
    get: async (u) => { rec('GET', u); return { works: [{ id: 'w1' }] }; },
    post: async (u, b) => { rec('POST', u, b); return { ok: true }; },
    patch: async (u, b) => { rec('PATCH', u, b); return { ok: true }; },
    del: async (u) => { rec('DEL', u); return { ok: true }; },
    download: async (u) => { rec('DOWNLOAD', u); },
  };
  ctx.Tasks = { store: { jobs: {}, order: [] }, refresh: () => {}, cancel: async () => {} };
  vm.runInContext(read('static/spa/js/views/studio-sheet.js'), ctx);
  return { ctx, comp: ctx.Views.studioSheet, calls };
}

function setup(opts) {
  const h = harness();
  const events = [];
  const props = Object.assign({ mode: '', ctx: null, chapter: null, idea: null, entry: null }, opts.props || {});
  const st = h.comp.setup(props, { emit: (...a) => events.push(a) });
  return { ...h, st, props, events };
}

test('sheet component shape: 8 modes, emits, micro-chat getter', () => {
  const { comp, ctx } = harness();
  assert.ok(comp);
  eq(comp.emits, ['close', 'mutated']);
  assert.ok('MicroChat' in comp.components); // 延迟取值（micro-chat.js 加载顺序在后）
  assert.doesNotThrow(() => ctx.Vue.compile(comp.template));
  for (const m of ['edit', 'tasks', 'export', 'set', 'micro', 'idea', 'ver', 'bible']) {
    assert.match(comp.template, new RegExp(`v-(if|else-if)="mode === '${m}'"`), `mode ${m}`);
  }
});

test('novel edit: PATCH seasons with content for edited chapter', async () => {
  const { st, events, calls } = setup({
    props: {
      mode: 'edit',
      ctx: { line: 'novel', project: { id: 'p1' }, detail: { chapters: [{ index: 1, title: 'a', summary: 'b' }, { index: 2, title: 't', summary: 'su' }] } },
      chapter: { index: 2, season_id: 's1', title: 't', summary: 'su', content: 'c' },
    },
  });
  st.editForm.value = { title: '新题', summary: '新摘', content: '新文' };
  await st.saveEdit();
  const patch = calls.api.find((c) => c[0] === 'PATCH');
  assert.equal(patch[1], '/api/novels/seasons/s1');
  eq(patch[2].chapters, [
    { title: 'a', summary: 'b' },
    { title: '新题', summary: '新摘', content: '新文' },
  ]);
  eq(events, [['mutated']]);
});

test('drama edit: POST edit/{index} with seconds, then PATCH seasons', async () => {
  const { st, calls } = setup({
    props: {
      mode: 'edit',
      ctx: { line: 'drama', project: { id: 'p1' }, detail: { chapters: [{ index: 0, title: 'x', summary: 'y' }] } },
      chapter: { index: 0, season_id: 'e1', title: 'x', summary: 'y', prompt: 'p', negative_prompt: 'n', seconds: 12 },
    },
  });
  st.editForm.value = { title: 'x', summary: 'y', prompt: 'p2', negative_prompt: 'n', seconds: 30 };
  await st.saveEdit();
  const post = calls.api.find((c) => c[0] === 'POST');
  assert.equal(post[1], '/api/dramas/edit/0');
  assert.equal(post[2].seconds, 30);
  assert.equal(post[2].prompt, 'p2');
  const patch = calls.api.find((c) => c[0] === 'PATCH');
  assert.equal(patch[1], '/api/dramas/seasons/e1');
});

test('idea: save posts text, delete closes', async () => {
  const { st, events, calls } = setup({
    props: { mode: 'idea', ctx: { line: 'comic', project: { id: 'p1' }, detail: {} }, idea: { id: 9, text: '反转' } },
  });
  st.ideaForm.value.text = '改后';
  await st.saveIdea();
  eq(calls.api, [['POST', '/api/comics/p1/ideas/9', { text: '改后' }]]);
  eq(events, [['mutated']]);
  await st.delIdea();
  eq(calls.api[1], ['DEL', '/api/comics/p1/ideas/9']);
  eq(events, [['mutated'], ['mutated'], ['close']]); // 保存 + 删除后关闭
});

test('set: novel config / comic rename+config / season arc', async () => {
  const novel = setup({
    props: { mode: 'set', ctx: { line: 'novel', project: { id: 'p1', title: 'T', global_prompt: 'G', llm_config_id: 'c1' }, detail: { seasons: [{ id: 's1', number: 1, title: 'S1' }] } } },
  });
  novel.st.setForm.value = { title: 'T2', global: 'G2', llm: 'c2', arc: '新大纲' };
  novel.st.setSeason.value = 's1';
  await novel.st.saveSet();
  const cfg = novel.calls.api.find((c) => c[0] === 'POST' && c[1] === '/api/novels/config');
  eq(cfg[2], { title: 'T2', global_prompt: 'G2', llm_config_id: 'c2' });
  eq(novel.calls.api.find((c) => c[0] === 'PATCH'), ['PATCH', '/api/novels/seasons/s1', { arc: '新大纲' }]);

  const comic = setup({
    props: { mode: 'set', ctx: { line: 'comic', project: { id: 'p1', title: 'T', drawthings_config_id: 'd1', llm_config_id: 'c1' }, detail: {} } },
  });
  comic.st.setForm.value = { title: 'T2', llm: 'c2', arc: '' };
  await comic.st.saveSet();
  eq(comic.calls.api.map((c) => [c[0], c[1]]), [
    ['POST', '/api/comics/rename'],
    ['POST', '/api/comics/config'],
  ]);
  eq(comic.calls.api[1][2], { llm_config_id: 'c2', drawthings_config_id: 'd1' });
});

test('versions: list fetch and restore', async () => {
  const { st, events, calls } = setup({
    props: { mode: 'ver', ctx: { line: 'comic', project: { id: 'p1' }, detail: {} }, chapter: { index: 3 } },
  });
  await new Promise((r) => setTimeout(r, 0)); // 立即 watch 已触发 loadVersions
  eq(calls.api, [['GET', '/api/comics/p1/chapters/3/versions']]);
  await st.restoreVer({ id: 5 });
  eq(calls.api[1], ['POST', '/api/comics/p1/chapters/3/versions/5/restore']);
  eq(events, [['mutated']]);
});

test('bible: add / update entry / delete', async () => {
  const { st, calls } = setup({
    props: { mode: 'bible', ctx: { line: 'drama', project: { id: 'p1' }, detail: { bible: [{ id: 2, kind: '人物', name: '阿零', note: 'n' }] } }, entry: { id: 2, kind: '人物', name: '阿零', note: 'n' } },
  });
  st.entryForm.value.name = '阿零改';
  await st.saveEntry(st.entryForm.value);
  eq(calls.api, [['POST', '/api/dramas/p1/bible/2', { kind: '人物', name: '阿零改', note: 'n' }]]);
  await st.addEntry();
  eq(calls.api[1], ['POST', '/api/dramas/p1/bible', { kind: '', name: '', note: '' }]);
  await st.delEntry({ id: 2 });
  eq(calls.api[2], ['DEL', '/api/dramas/p1/bible/2']);
});

test('export: novel TXT / comic ZIP+season / PDF', async () => {
  const novel = setup({ props: { mode: 'export', ctx: { line: 'novel', project: { id: 'p1' }, detail: {} } } });
  await novel.st.exportTxt();
  eq(novel.calls.api, [['DOWNLOAD', '/api/novels/p1/text/export']]);

  const comic = setup({ props: { mode: 'export', ctx: { line: 'comic', project: { id: 'p1' }, detail: { seasons: [{ id: 's2' }] } } } });
  comic.st.expSeason.value = 's2';
  await comic.st.exportZip();
  await comic.st.exportPdf();
  eq(comic.calls.api, [
    ['DOWNLOAD', '/api/comics/p1/export/zip?season_id=s2'],
    ['DOWNLOAD', '/api/comics/p1/export/pdf?season_id=s2'],
  ]);
});

test('micro: latest work -> session -> messages, no-work empty', async () => {
  const h = harness();
  const queue = [
    { works: [{ id: 'w1' }] },
    { work: { id: 'w1', work_kind: 'novel', vision: 1 }, sessions: [{ id: 's1', title: 'x' }] },
    { messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'yo', media_url: '/m.png' }] },
  ];
  h.ctx.API.get = async (u) => { h.calls.api.push(['GET', u]); return queue.shift(); };
  const events = [];
  const props = { mode: 'micro', ctx: { line: 'novel', project: { id: 'p1' }, detail: {} }, chapter: null, idea: null, entry: null };
  const st = h.comp.setup(props, { emit: (...a) => events.push(a) }); // 立即 watch 已触发 loadMicro
  await new Promise((r) => setTimeout(r, 0)); // 冲刷微任务链（列表 → 详情 → 消息）
  assert.equal(st.micro.value.work.id, 'w1');
  assert.equal(st.micro.value.sid, 's1');
  assert.equal(st.micro.value.msgs.length, 2);
  assert.equal(st.micro.value.msgs[1].blocks.length, 2); // content + media_url → blocks
  assert.equal(st.microNovel.value, true);

  const empty = setup({ props: { mode: 'micro', ctx: { line: 'novel', project: { id: 'p1' }, detail: {} } } });
  empty.ctx.API.get = async () => ({ works: [] });
  await empty.st.loadMicro();
  assert.equal(empty.st.micro.value.work, null);
});

test('esc closes only when sheet open; tasks mapping', async () => {
  const open = setup({ props: { mode: 'tasks', ctx: { line: 'novel', project: { id: 'p1' }, detail: {} } } });
  open.st.onKey({ key: 'Escape' });
  eq(open.events, [['close']]);
  open.st.onKey({ key: 'a' });
  assert.equal(open.events.length, 1);

  const closed = setup({ props: { mode: '', ctx: null } });
  closed.st.onKey({ key: 'Escape' });
  assert.equal(closed.events.length, 0);

  open.ctx.Tasks.store.jobs = { j1: { id: 'j1', status: 'running', kind: 'gen', title: 't' } };
  open.ctx.Tasks.store.order = ['j1'];
  assert.equal(open.st.jobs.value.length, 1);
  assert.equal(open.st.statusText('running'), 'running'); // 键缺失时回退原始状态
  assert.equal(open.st.kindText('gen'), 'gen');
});
