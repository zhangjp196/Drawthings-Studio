// Run with: node --test tests/test_studio_shell.js
// 创作外壳（v10）落地锁：四组件可编译 / rail 检索·排序·分页·打卡 / strip 进度 / palette 匹配跳转 /
// zen 字数与保存补丁 / i18n 双语键 / shell.css 前缀与 v10 尺寸 / index.html 接线。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const SHELL_VIEWS = [
  ['studio-rail', 'studioRail'],
  ['studio-strip', 'studioStrip'],
  ['studio-palette', 'studioPalette'],
  ['studio-zen', 'zenOverlay'],
];

// vm 环境复刻浏览器：vue UMD + router.js 暴露的 bare 全局（ref/computed/watch/onMounted/reactive）
// + i18n（真实字典，键缺失会 warn，用于兜底验证）+ 外壳组件。
function makeCtx(opts = {}) {
  const store = new Map(Object.entries(opts.store || {}));
  const ctx = {
    console,
    URLSearchParams,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    },
    API: opts.API || { get: async () => ({ projects: [] }) },
    document: { documentElement: { setAttribute() {} }, title: '', createElement: () => ({ setAttribute() {}, style: {} }) },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('static/vendor/vue.global.prod.js'), ctx);
  ctx.ref = ctx.Vue.ref;
  ctx.reactive = ctx.Vue.reactive;
  ctx.computed = ctx.Vue.computed;
  ctx.watch = ctx.Vue.watch;
  ctx.onMounted = () => {};
  vm.runInContext(read('static/spa/js/i18n.js'), ctx);
  for (const [file] of SHELL_VIEWS) vm.runInContext(read(`static/spa/js/views/${file}.js`), ctx);
  return ctx;
}

const P = (id, title, extra = {}) => ({
  id,
  title,
  origin: title,
  updated_at: extra.u || '2026-01-01T00:00:00',
  chapter_count: extra.c || 0,
  word_count: extra.w || 0,
});

test('shell components compile, register and declare emits', () => {
  const ctx = makeCtx();
  for (const [file, name] of SHELL_VIEWS) {
    const comp = ctx.Views[name];
    assert.ok(comp, `${name} missing`);
    assert.ok(Array.isArray(comp.emits), `${name} emits`);
    assert.doesNotThrow(() => ctx.Vue.compile(comp.template), `${file} template`);
  }
  assert.equal(JSON.stringify(ctx.Views.studioRail.emits), JSON.stringify(['open', 'new', 'tasks', 'micro', 'configs', 'theme']));
  assert.equal(JSON.stringify(ctx.Views.studioStrip.emits), JSON.stringify(['add-chapter', 'idea', 'zen', 'palette']));
  assert.equal(JSON.stringify(ctx.Views.studioPalette.emits), JSON.stringify(['jump']));
  assert.equal(JSON.stringify(ctx.Views.zenOverlay.emits), JSON.stringify(['save', 'close']));
});

test('rail aggregates three lines, filters, sorts and resets page', async () => {
  const comics = [P('c1', '雾港来信', { u: '2026-03-01T10:00:00', c: 3, w: 5000 })];
  const dramas = [P('d1', '长夜', { u: '2026-02-15T10:00:00', c: 1, w: 100 })];
  const novels = [P('n1', '雾山', { u: '2026-01-20T10:00:00', c: 12, w: 9000 }), P('n2', '旧年', { u: '2026-04-01T10:00:00', c: 2, w: 3000 })];
  const ctx = makeCtx({
    API: { get: async (u) => ({ projects: ({ '/api/comics': comics, '/api/dramas': dramas, '/api/novels': novels })[u.split('?')[0]] || [] }) },
  });
  const api = ctx.Views.studioRail.setup({ selected: '', dailyGoal: 1000 }, { emit: () => {} });
  await api.load();
  assert.equal(api.projects.value.length, 4);
  assert.equal(api.loadErr.value, '');
  // 默认 recent：updated_at 倒序
  assert.equal(api.list.value.map((p) => p.id).join(','), 'n2,c1,d1,n1');
  // name：zh 拼音升序
  api.f.sort = 'name';
  assert.equal(JSON.stringify(api.list.value.map((p) => p.title)), JSON.stringify(['旧年', '雾港来信', '雾山', '长夜']));
  // words：字数倒序（_project_view 无字数字段时回退 word_count/words，此处有值）
  api.f.sort = 'words';
  assert.equal(api.list.value.map((p) => p.word_count).join(','), '9000,5000,3000,100');
  // 搜索（模糊包含）
  api.f.sort = 'recent';
  api.f.q = '雾';
  assert.equal(api.list.value.map((p) => p.id).join(','), 'c1,n1');
  // 类型 chip
  api.f.q = '';
  api.f.kind = 'comic';
  assert.equal(api.list.value.length, 1);
  // 过滤条件变化 → 页码重置（watch 经调度器异步 flush）
  api.f.page = 2;
  api.f.kind = 'all';
  api.f.q = '雾';
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(api.f.page, 1);
});

test('rail paginates 10 per page and clamps', async () => {
  const novels = Array.from({ length: 12 }, (_, i) => P('n' + i, '书' + i, { u: `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00` }));
  const ctx = makeCtx({ API: { get: async (u) => ({ projects: u.split('?')[0] === '/api/novels' ? novels : [] }) } });
  const api = ctx.Views.studioRail.setup({ selected: '', dailyGoal: 1000 }, { emit: () => {} });
  await api.load();
  assert.equal(api.totalPages.value, 2);
  assert.equal(api.rows.value.length, 10);
  api.stepPage(1);
  assert.equal(api.f.page, 2);
  assert.equal(api.rows.value.length, 2);
  api.stepPage(-1);
  api.stepPage(-1); // 越过下界钳制到第 1 页
  assert.equal(api.f.page, 1);
  assert.equal(api.rows.value.length, 10);
});

test('rail emits open/new and tracks daily check-in', async () => {
  const ctx = makeCtx({ API: { get: async (u) => ({ projects: u.split('?')[0] === '/api/novels' ? [P('n1', '雾山')] : [] }) } });
  const emitted = [];
  const api = ctx.Views.studioRail.setup({ selected: '', dailyGoal: 1000 }, { emit: (...a) => emitted.push(a) });
  await api.load();
  api.open({ id: 'n1', kind: 'novel' });
  assert.equal(JSON.stringify(emitted.at(-1)), JSON.stringify(['open', { line: 'novel', id: 'n1' }]));
  api.doNew('comic');
  assert.equal(JSON.stringify(emitted.at(-1)), JSON.stringify(['new', { kind: 'comic' }]));
  api.addChars(120);
  assert.equal(api.daily.value.chars, 120);
  assert.equal(api.dailyPct.value, 12);
  assert.ok(ctx.localStorage.getItem('ds-studio-daily'), 'daily persisted');
  assert.ok(typeof api.greet.value === 'string' && api.greet.value.length > 0, 'greeting');
});

test('strip shows done-chapter progress', () => {
  const ctx = makeCtx();
  const api = ctx.Views.studioStrip.setup(
    { project: { title: '雾港来信', kind: 'comic' }, detail: { chapters: [{ status: 'done' }, { status: 'pending' }, { status: 'done' }] } },
    { emit: () => {} },
  );
  assert.equal(api.total.value, 3);
  assert.equal(api.done.value, 2);
  assert.equal(api.donePct.value, 67);
});

test('palette matches chapters, ideas, bible and other projects, jumps on enter', () => {
  const ctx = makeCtx();
  const emitted = [];
  const box = {
    detail: {
      project: { id: 'p1' },
      chapters: [{ index: 0, title: '雾港来信' }, { index: 1, title: '长夜' }],
      ideas: [{ id: 9, text: '灯塔' }],
      bible: [{ id: 3, name: '角色', note: '雾港' }],
    },
    projects: [{ id: 'p1', kind: 'comic', title: '当前' }, { id: 'p2', kind: 'novel', title: '雾山' }],
  };
  const api = ctx.Views.studioPalette.setup({ ctx: box }, { emit: (...a) => emitted.push(a) });
  assert.equal(api.items.value.length, 5); // 当前项目自身不进 project 组
  api.q.value = '雾';
  assert.equal(JSON.stringify(api.items.value.map((i) => i.type + ':' + i.id)), JSON.stringify(['chapter:0', 'entry:3', 'project:p2']));
  api.runAt(0);
  assert.equal(JSON.stringify(emitted.at(-1)), JSON.stringify(['jump', { type: 'chapter', id: 0 }]));
  api.move(1);
  api.run();
  assert.equal(JSON.stringify(emitted.at(-1)), JSON.stringify(['jump', { type: 'entry', id: 3 }]));
  api.q.value = 'zzz';
  assert.equal(api.items.value.length, 0);
  api.run();
  assert.equal(emitted.length, 2, 'no emit on empty result');
});

test('zen counts words and emits save patch / close', () => {
  const ctx = makeCtx();
  const emitted = [];
  const api = ctx.Views.zenOverlay.setup({ chapter: { title: 'T', summary: 'S', content: 'abc', target: 10 } }, { emit: (...a) => emitted.push(a) });
  assert.equal(api.stats.value, '3 / 10');
  api.content.value = 'abcdefg';
  assert.equal(api.stats.value, '7 / 10');
  api.save();
  assert.equal(JSON.stringify(emitted.at(-1)), JSON.stringify(['save', { title: 'T', summary: 'S', content: 'abcdefg' }]));
  api.close();
  assert.equal(JSON.stringify(emitted.at(-1)), JSON.stringify(['close']));
  // 无目标字数时只显示长度
  const api2 = ctx.Views.zenOverlay.setup({ chapter: { title: '', summary: '', content: 'abc', target: 0 } }, { emit: () => {} });
  assert.equal(api2.stats.value, '3');
});

test('shell i18n keys exist in zh and en', () => {
  const i18n = read('static/spa/js/i18n.js');
  const keys = [
    'rail.search', 'rail.all', 'rail.recent', 'rail.name', 'rail.words', 'rail.new', 'rail.tasks',
    'rail.micro', 'rail.configs', 'rail.theme', 'rail.checkin',
    'strip.addChapter', 'strip.idea', 'strip.zen', 'strip.palette',
    'pal.ph', 'pal.empty', 'zen.save', 'zen.close',
    'common.unnamed', 'proj.comic', 'proj.drama', 'proj.novel', 'proj.empty',
    'novel.tabChapters', 'sheet.idea', 'sheet.bible', 'novel.chSummary', 'novel.chContentPh',
  ];
  for (const k of keys) {
    const hits = i18n.match(new RegExp(`'${k.replace(/\./g, '\\.')}'`, 'g')) || [];
    assert.equal(hits.length, 2, `${k} zh+en`);
  }
});

test('shell.css carries the four prefixes and v10 sizes; index.html wires the views', () => {
  const css = read('static/spa/css/shell.css');
  for (const p of ['.ru-', '.su-', '.pa-', '.ze-']) assert.ok(css.includes(p), `${p} missing`);
  assert.match(css, /width: 236px/, 'rail width');
  assert.match(css, /height: 48px/, 'strip height');
  const html = read('static/spa/index.html');
  for (const [file] of SHELL_VIEWS) assert.ok(html.includes(`views/${file}.js`), `${file} not wired`);
  assert.ok(html.includes('css/shell.css'), 'shell.css not linked');
});