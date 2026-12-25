// Run with: node --test tests/test_studio_preview.js
// studio v10 成稿预览：按线区分（小说=正文 / 漫画=漫画页 / 短剧=片段视频），
// 不混入剧本文本、提示词、摘要、大纲等额外内容；导出按钮路由三线正确。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));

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
  ctx.API = { download: async (u) => { calls.push(u); } };
  vm.runInContext(read('static/spa/js/views/studio-preview.js'), ctx);
  return { ctx, calls, comp: ctx.Views.studioPreview };
}

test('preview compiles, is line-specific and carries no prompt/script/idea extras', () => {
  const { ctx, comp } = makeCtx();
  assert.doesNotThrow(() => ctx.Vue.compile(comp.template));
  assert.match(comp.template.trim(), /^<div class="st-preview"/);
  // 模板里不应再出现技术性额外内容 / 灵感
  for (const bad of ['提示词', 'prompt', '剧本', 'st-doc-prompt', '灵感', 'idea']) {
    assert.ok(!comp.template.includes(bad), `预览模板不应包含 ${bad}`);
  }
  assert.ok(comp.template.includes("line === 'novel'"), '缺小说分支');
  assert.ok(comp.template.includes("line === 'comic'"), '缺漫画分支');
  assert.ok(comp.template.includes('st-dr-video'), '缺短剧视频分支');
});

test('preview (novel): only title, season/chapter headings and prose', async () => {
  const { comp, calls } = makeCtx();
  const api = comp.setup({
    line: 'novel',
    project: { id: 'n1', title: '雾港来信', origin: '第七封信', global_prompt: '散文', res_width: 512, res_height: 768 },
    seasons: [{ id: 's2', number: 2, title: '第二季 · 灯塔', arc: '第二季大纲', characters: [{ name: '林晚' }] }, { id: 's1', number: 1, title: '第一季 · 潮水', arc: '大纲', characters: [] }],
    chapters: [
      { index: 1, season_id: 's1', title: '母亲的抽屉', content: '六封信。', summary: '摘要不该出现', status: 'pending' },
      { index: 0, season_id: 's1', title: '潮水来信', content: '海雾漫过栈桥。', status: 'done' },
      { index: 2, season_id: 's2', title: '灯塔的光', content: '灯亮了。', status: 'done' },
    ],
  }, { emit: () => {} });
  const secs = plain(api.sections.value);
  assert.deepEqual(secs.map((s) => s.heading), ['第一季 · 潮水', '第二季 · 灯塔']);
  assert.deepEqual(secs[0].chapters.map((c) => c.title), ['潮水来信', '母亲的抽屉']);
  const ch = secs[0].chapters[0];
  assert.equal(ch.label, '第 1 章');
  assert.equal(ch.body, '海雾漫过栈桥。');
  assert.equal('prompt' in ch, false);
  assert.equal('summary' in ch, false);
  assert.equal(api.summaryText.value, '小说 · 2 季 · 3 章 · 15 字');
  await api.doExport('txt');
  assert.deepEqual(calls, ['/api/novels/n1/text/export']);
});

test('preview (comic): only chapter images in order (no script/summary/prompt/meta)', async () => {
  const { comp, calls } = makeCtx();
  const api = comp.setup({
    line: 'comic',
    project: { id: 'c1', title: '回到三国', origin: '主题', global_prompt: '全局要求', res_width: 512, res_height: 768 },
    seasons: [{ id: 's1', number: 1, title: '第 1 季「泥里的剧本」', arc: '大纲内容', characters: [{ name: '林北', desc: '账房' }] }],
    chapters: [{ index: 0, season_id: 's1', title: '未提交', summary: '摘要', description: '剧本内容', prompt: '英文提示词', width: 512, height: 768, media_url: '/media/a.png', status: 'done', score: 76 }],
  }, { emit: () => {} });
  const sec = plain(api.sections.value[0]);
  assert.equal(sec.heading, '第 1 季「泥里的剧本」');
  assert.equal('arc' in sec, false);
  assert.equal('chars' in sec, false);
  const ch = sec.chapters[0];
  assert.deepEqual(Object.keys(ch).sort(), ['body', 'index', 'label', 'media_url', 'title']);
  assert.equal(ch.label, '第 1 章');
  assert.equal(ch.media_url, '/media/a.png');
  assert.equal(ch.body, '');
  assert.equal(api.summaryText.value, '漫画 · 1 季 · 1 章');
  await api.doExport('zip');
  await api.doExport('pdf');
  assert.deepEqual(calls, ['/api/comics/c1/export/zip', '/api/comics/c1/export/pdf']);
});

test('preview (drama): only clip videos with 集/片段 units (no script/prompt/meta)', async () => {
  const { comp, calls } = makeCtx();
  const api = comp.setup({
    line: 'drama',
    project: { id: 'd1', title: '我在三国送外卖', global_prompt: '全局', res_width: 768, res_height: 512 },
    seasons: [{ id: 'e1', number: 1, title: '限时四时辰', arc: '大纲', characters: [] }],
    chapters: [{ index: 0, season_id: 'e1', title: '凌晨三点的单', summary: '摘要', description: '片段剧本', prompt: '镜头', media_url: '/media/a.mp4', width: 768, height: 512, seconds: 5, status: 'done' }],
  }, { emit: () => {} });
  const sec = plain(api.sections.value[0]);
  assert.equal(sec.heading, '限时四时辰');
  const ch = sec.chapters[0];
  assert.deepEqual(Object.keys(ch).sort(), ['body', 'index', 'label', 'media_url', 'title']);
  assert.equal(ch.label, '第 1 片段');
  assert.equal(ch.media_url, '/media/a.mp4');
  assert.equal(api.summaryText.value, '短剧 · 1 集 · 1 片段');
  await api.doExport('zip');
  await api.doExport('video');
  assert.deepEqual(calls, ['/api/dramas/d1/export/zip', '/api/dramas/d1/export/video']);
});
