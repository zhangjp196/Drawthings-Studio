// Run with: node --test tests/test_studio_preview.js
// studio v10 成稿预览（导出后的完整串稿）：小说按季/章拼接；漫画/短剧含媒体、剧本与提示词；
// 导出按钮路由三线正确；已删除灵感卡不再出现。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));
const tick = () => new Promise((r) => setTimeout(r, 0));

function makeCtx() {
  const store = new Map();
  const calls = [];
  const ctx = {
    console, setTimeout, clearTimeout,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    document: { documentElement: { setAttribute() {} }, title: '', createElement: () => ({ setAttribute() {}, style: {} }) },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('static/vendor/vue.global.prod.js'), ctx);
  ctx.ref = ctx.Vue.ref;
  ctx.computed = ctx.Vue.computed;
  vm.runInContext(read('static/spa/js/i18n.js'), ctx);
  vm.runInContext(read('static/spa/js/studio-ui.js'), ctx);
  ctx.API = {
    download: async (u) => { calls.push(u); },
  };
  vm.runInContext(read('static/spa/js/views/studio-preview.js'), ctx);
  return { ctx, calls, comp: ctx.Views.studioPreview };
}

test('preview compiles and renders export-style stitched parts', () => {
  const { ctx, comp } = makeCtx();
  assert.doesNotThrow(() => ctx.Vue.compile(comp.template));
  assert.match(comp.template.trim(), /^<div class="st-preview">/);
  assert.ok(comp.template.includes('st-doc'));
  assert.ok(!comp.template.toLowerCase().includes('idea'), '预览里不应再出现灵感');
});

test('preview: novel concatenates seasons and chapter contents in order', () => {
  const { comp, calls, ctx } = makeCtx();
  const api = comp.setup({
    line: 'novel',
    project: { id: 'n1', title: '雾港来信', kind: 'novel', origin: '第七封信', global_prompt: '' },
    seasons: [{ id: 's2', number: 2, title: '第二季 · 灯塔' }, { id: 's1', number: 1, title: '第一季 · 潮水', arc: '第一季大纲', characters: [] }],
    chapters: [
      { index: 1, season_id: 's1', title: '母亲的抽屉', content: '六封信。', status: 'pending' },
      { index: 0, season_id: 's1', title: '潮水来信', content: '海雾漫过栈桥。', status: 'done' },
      { index: 2, season_id: 's2', title: '灯塔的光', content: '灯亮了。', status: 'done' },
    ],
  }, { emit: () => {} });
  const secs = plain(api.sections.value);
  assert.equal(secs.length, 2);
  assert.deepEqual(secs.map((s) => s.heading), ['第一季 · 潮水', '第二季 · 灯塔']);
  assert.deepEqual(secs[0].chapters.map((c) => c.title), ['潮水来信', '母亲的抽屉']);
  assert.equal(secs[0].chapters[0].body, '海雾漫过栈桥。');
  assert.equal(secs[0].chapters[0].done, true);
  assert.equal(api.summaryText.value, '2 季 · 3 章 · 15 字');
  api.doExport('txt');
  assert.deepEqual(calls, ['/api/novels/n1/text/export']);
  assert.equal(ctx.Views.studioPreview.props.line.default, 'novel');
});

test('preview: comic keeps season arc, media image, script and prompt; export zip+pdf', async () => {
  const { comp, calls, ctx } = makeCtx();
  const api = comp.setup({
    line: 'comic',
    project: { id: 'c1', title: '齿轮城', kind: 'comic', global_prompt: '中文', res_width: 512, res_height: 768 },
    seasons: [{ id: 's1', number: 1, title: '第 1 季「第一卷」', arc: '大纲内容', characters: [{ name: '林北', desc: '账房' }] }],
    chapters: [{ index: 0, season_id: 's1', title: '发条心', summary: '摘要', description: '剧本内容', prompt: '英文提示词', width: 512, height: 768, media_url: '/media/a.png', status: 'done' }],
  }, { emit: () => {} });
  const sec = plain(api.sections.value[0]);
  assert.equal(sec.heading, '第 1 季「第一卷」');
  assert.deepEqual(sec.chars, ['林北 · 账房']);
  const ch = sec.chapters[0];
  assert.equal(ch.n, '第 1 章');
  assert.equal(ch.media_url, '/media/a.png');
  assert.equal(ch.body, '剧本内容');
  assert.equal(ch.prompt, '英文提示词');
  assert.equal(ch.meta, '512×768');
  assert.equal(api.summaryText.value, '1 季 · 1 章');
  await api.doExport('zip');
  await api.doExport('pdf');
  assert.deepEqual(calls, ['/api/comics/c1/export/zip', '/api/comics/c1/export/pdf']);
  assert.ok(ctx.Views.studioPreview.template.includes('video'));
});

test('preview: drama uses 集/片段 units and video export', async () => {
  const { comp, calls } = makeCtx();
  const api = comp.setup({
    line: 'drama',
    project: { id: 'd1', title: '我在三国送外卖', kind: 'drama', res_width: 768, res_height: 512 },
    seasons: [{ id: 'e1', number: 1, title: '限时四时辰', arc: '', characters: [] }],
    chapters: [{ index: 0, season_id: 'e1', title: '凌晨三点的单', description: '片段剧本', prompt: '镜头', media_url: '/media/a.mp4', width: 768, height: 512, seconds: 5, status: 'done' }],
  }, { emit: () => {} });
  const sec = plain(api.sections.value[0]);
  assert.equal(sec.heading, '限时四时辰');
  assert.equal(sec.chapters[0].n, '第 1 片段');
  assert.equal(sec.chapters[0].meta, '768×512 · 5s');
  assert.equal(api.summaryText.value, '1 集 · 1 片段');
  await api.doExport('zip');
  await api.doExport('video');
  assert.deepEqual(calls, ['/api/dramas/d1/export/zip', '/api/dramas/d1/export/video']);
});
