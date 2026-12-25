// Run with: node --test tests/test_studio_strip.js
// studio v10 顶条（B）落地锁：可编译 / emits 契约 / 标题与类型标记 / 目标进度与字数 / 空项目不报错。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

function makeCtx() {
  const store = new Map();
  const ctx = {
    console,
    setTimeout,
    clearTimeout,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    },
    document: {
      documentElement: { setAttribute() {} },
      title: '',
      createElement: () => ({ setAttribute() {}, style: {} }),
    },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('static/vendor/vue.global.prod.js'), ctx);
  ctx.ref = ctx.Vue.ref;
  ctx.reactive = ctx.Vue.reactive;
  ctx.computed = ctx.Vue.computed;
  vm.runInContext(read('static/spa/js/i18n.js'), ctx);
  vm.runInContext(read('static/spa/js/studio-ui.js'), ctx);
  vm.runInContext(read('static/spa/js/views/studio-strip.js'), ctx);
  return ctx;
}

test('strip compiles, registers and declares the v10 emits', () => {
  const ctx = makeCtx();
  const comp = ctx.Views.studioStrip;
  assert.ok(comp, 'Views.studioStrip missing');
  assert.doesNotThrow(() => ctx.Vue.compile(comp.template), 'template must compile');
  assert.equal(
    JSON.stringify(comp.emits),
    JSON.stringify(['add-chapter', 'add-idea', 'palette', 'zen', 'new', 'back']),
  );
  // 顶层就是原型 .strip，复用 studio.css，不引入私有类名
  assert.match(comp.template.trim(), /^<div class="st-strip">/);
  assert.ok(comp.template.includes('class="st-ti"'));
  assert.ok(comp.template.includes('class="st-kind"'));
  assert.ok(comp.template.includes('class="st-goal"'));
  assert.ok(comp.template.includes('class="st-bar"'));
  assert.ok(comp.template.includes('class="st-btn st-pri"'));
  assert.equal((comp.template.match(/class="st-ib"/g) || []).length, 4, '4 icon buttons');
});

test('strip emits from its five controls', () => {
  const ctx = makeCtx();
  const tpl = ctx.Views.studioStrip.template;
  for (const ev of ['add-chapter', 'add-idea', 'palette', 'zen', 'new', 'back']) {
    assert.ok(tpl.includes(`$emit('${ev}')`), `missing emit ${ev}`);
  }
  // 四个图标钮 16×16 SVG 与原型一致
  for (const svg of [
    '<path d="M8 3v10M3 8h10"/>',
    '<path d="M3 3h10v7l-3 3H3zM10 13v-3h3"/>',
    '<circle cx="7" cy="7" r="4.4"/><path d="M10.4 10.4L14 14"/>',
    '<path d="M2.5 12.5l1-3.5 8-8 2.5 2.5-8 8z M2.5 12.5L5 12"/>',
  ]) {
    assert.ok(tpl.includes(svg), `missing icon ${svg}`);
  }
  assert.equal((tpl.match(/class="ic" viewBox="0 0 16 16"/g) || []).length, 6);
});

test('strip shows title, kind mark, goal progress and word count', () => {
  const ctx = makeCtx();
  const api = ctx.Views.studioStrip.setup(
    {
      project: { title: '雾港来信', kind: 'novel' },
      detail: {
        chapters: [
          { content: 'a'.repeat(600) },
          { content: 'b'.repeat(634) },
          { content: '' },
        ],
      },
      line: 'novel',
    },
    { emit: () => {} },
  );
  assert.equal(api.title.value, '雾港来信');
  assert.equal(api.kindMark.value, '季/章');
  assert.equal(api.words.value, 1234);
  assert.equal(api.goal.value, 20000);
  assert.equal(api.pct.value, 6);
  assert.equal(api.goalText.value, '1,234 / 20,000 字');
  assert.equal(api.tip.value.addChapter, '落一章');
  assert.equal(api.tip.value.addIdea, '灵感卡');
  assert.equal(api.tip.value.palette, '检索 ⌘K');
  assert.equal(api.tip.value.zen, '沉浸');
  assert.equal(api.tip.value.new, '新建');
});

test('strip follows line units (drama = 集/片段) and falls back to project.kind', () => {
  const ctx = makeCtx();
  const drama = ctx.Views.studioStrip.setup(
    { project: { kind: 'drama' }, detail: { chapters: [] }, line: 'drama' },
    { emit: () => {} },
  );
  assert.equal(drama.kindMark.value, '集/片段');
  const comic = ctx.Views.studioStrip.setup(
    { project: { kind: 'comic' }, detail: { chapters: [] }, line: '' },
    { emit: () => {} },
  );
  assert.equal(comic.kindMark.value, '季/章');
});

test('strip progress follows StUI.state.cfg.goal and clamps at 100%', () => {
  const ctx = makeCtx();
  const api = ctx.Views.studioStrip.setup(
    { project: { title: '长夜', kind: 'novel' }, detail: { chapters: [{ content: 'x'.repeat(3000) }] }, line: 'novel' },
    { emit: () => {} },
  );
  assert.equal(api.pct.value, 15);
  ctx.StUI.state.cfg.goal = 1000;
  assert.equal(api.pct.value, 100, 'progress clamps to 100%');
  assert.equal(api.goalText.value, '3,000 / 1,000 字');
  ctx.StUI.state.cfg.goal = 0;
  assert.equal(api.pct.value, 0, 'zero goal must not divide by zero');
  assert.equal(api.goal.value, 0);
  // 漫画/短剧不看字数目标：进度按 已成/总数 章（片段）
  const drama = ctx.Views.studioStrip.setup(
    { project: { title: '长夜', kind: 'drama' }, detail: { chapters: [{ status: 'done' }, { status: 'todo' }] }, line: 'drama' },
    { emit: () => {} },
  );
  assert.equal(drama.pct.value, 50);
  assert.equal(drama.goalText.value, '1 / 2 片段');
});

test('strip falls back to origin and switches copy to English', () => {
  const ctx = makeCtx();
  ctx.I18N.set('en');
  const api = ctx.Views.studioStrip.setup(
    { project: { origin: 'Fog Harbor', kind: 'novel' }, detail: { chapters: [{ content: 'x'.repeat(1234) }] }, line: 'novel' },
    { emit: () => {} },
  );
  assert.equal(api.title.value, 'Fog Harbor');
  assert.equal(api.kindMark.value, 'season/ch');
  assert.equal(api.goalText.value, '1,234 / 20,000 words');
  assert.equal(api.tip.value.addChapter, 'Add a chapter');
  assert.equal(api.tip.value.new, 'New');
});

test('strip renders without a project/detail (empty shell) without throwing', () => {
  const ctx = makeCtx();
  const api = ctx.Views.studioStrip.setup({ project: null, detail: null, line: '' }, { emit: () => {} });
  assert.equal(api.title.value, '');
  assert.equal(api.kindMark.value, '');
  assert.equal(api.words.value, 0);
  assert.equal(api.pct.value, 0);
  assert.equal(api.goalText.value, '0 / 20,000 字');
  assert.doesNotThrow(() => ctx.Vue.compile(ctx.Views.studioStrip.template));
});
