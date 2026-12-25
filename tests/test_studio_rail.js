// Run with: node --test tests/test_studio_rail.js
// studio v10 左栏（A）落地锁：模板可编译 / emits 契约 / 三线聚合 / 搜索·chip·排序·分页 /
// 条件变化回第 1 页 / 空态双语 / 打卡条与工单角标 / 只使用 studio.css 既有 st- 类（不新增样式）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

// vm 环境复刻浏览器：vue UMD + router.js 暴露的 bare 全局 + i18n（真实字典）+ studio-ui（StUI）
// + Tasks（activeCount 角标）+ 左栏组件。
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
    Tasks: opts.Tasks || { activeCount: () => 0 },
    document: {
      documentElement: { setAttribute() {} },
      title: '',
      createElement: () => ({ setAttribute() {}, style: {}, children: [] }),
    },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('static/vendor/vue.global.prod.js'), ctx);
  // 默认复刻 router.js 暴露的 bare 全局；bare:false 时只留 Vue（模拟没有 router.js 的集成环境）
  if (opts.bare !== false) {
    ctx.ref = ctx.Vue.ref;
    ctx.reactive = ctx.Vue.reactive;
    ctx.computed = ctx.Vue.computed;
    ctx.watch = ctx.Vue.watch;
    ctx.onMounted = () => {};
  }
  vm.runInContext(read('static/spa/js/i18n.js'), ctx);
  vm.runInContext(read('static/spa/js/studio-ui.js'), ctx);
  vm.runInContext(read('static/spa/js/views/studio-rail.js'), ctx);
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

// 三线假数据：接口键为去掉 query 的路径（组件固定 ?size=100&sort=desc）
function apiStub(table) {
  return {
    get: async (u) => {
      const key = u.split('?')[0];
      assert.match(u, /\?size=100&sort=desc$/, `rail 拉取参数：${u}`);
      return { projects: table[key] || [] };
    },
  };
}

function setup(opts = {}) {
  const ctx = makeCtx(opts);
  const emitted = [];
  const api = ctx.Views.studioRail.setup({ selected: opts.selected || '' }, { emit: (...a) => emitted.push(a) });
  return { ctx, api, emitted };
}

test('rail compiles, registers and declares the v10 contract', () => {
  const { ctx, api } = setup();
  const comp = ctx.Views.studioRail;
  assert.ok(comp, 'Views.studioRail missing');
  assert.doesNotThrow(() => ctx.Vue.compile(comp.template), 'template compiles');
  assert.equal(JSON.stringify(comp.emits), JSON.stringify(['open']));
  assert.equal(JSON.stringify(Object.keys(comp.props)), JSON.stringify(['selected', 'kind']));
  assert.equal(comp.props.selected.type.name, 'String');
  // 全局动作（新建项目/工单/夜昼）已上移到顶条右上，左栏不再重复
  assert.ok(!comp.template.includes("$emit('new')") && !comp.template.includes("$emit('tasks')") && !comp.template.includes("$emit('theme')"), '左栏不应再有全局 frow');
  // 打卡条与工单角标的数据源
  assert.ok(!comp.template.includes("$emit('micro')") && !comp.template.includes("$emit('set')"), '左栏不应再重复微创作/设置入口');
  assert.ok(comp.template.includes('st-daily') && comp.template.includes('dailyPct'));
  assert.ok(!comp.template.includes('st-pfilter') && !comp.template.includes('st-pchips'), '左栏过滤块应已移除');
  assert.ok(!comp.template.includes('class="st-b"'), '任务角标已上移顶条');
  assert.equal(api.daily.value, ctx.StUI.state.daily, 'daily 单一来源 StUI.state.daily');
});

test('setup pulls the composition API off Vue itself (no router.js bare globals)', async () => {
  // 集成环境可能只加载 vue.global + 组件：setup 里必须自己从 Vue 解构 ref/reactive/computed/watch/onMounted
  const { api } = setup({ bare: false, API: apiStub({ '/api/comics': [P('c1', '雾港来信', { w: 12 })] }) });
  await api.load();
  assert.equal(api.rows.value.length, 1);
  assert.equal(api.rows.value[0].id, 'c1');
  api.f.kind = 'comic';
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(api.f.page, 1);
  assert.equal(api.t.value.empty, '无匹配项目');
});

test('rail aggregates the three lines with kind', async () => {
  const { api } = setup({
    API: apiStub({
      '/api/novels': [P('n1', '雾山', { u: '2026-01-20T10:00:00', w: 9000 })],
      '/api/comics': [P('c1', '雾港来信', { u: '2026-03-01T10:00:00', w: 5000, c: 3 })],
      '/api/dramas': [P('d1', '长夜', { u: '2026-02-15T10:00:00', w: 100, c: 2 })],
    }),
  });
  await api.load();
  assert.equal(api.projects.value.length, 3);
  assert.equal(api.projects.value.map((p) => p.kind).sort().join(','), 'comic,drama,novel');
  assert.equal(api.kinds.join(','), 'novel,comic,drama');
  // 默认 recent：updated_at 全局倒序（三线合并后仍按最近排）
  assert.equal(api.list.value.map((p) => p.id).join(','), 'c1,d1,n1');
  assert.equal(api.rows.value.map((p) => p.id).join(','), 'c1,d1,n1');
  // 行卡右侧字数取 word_count
  assert.equal(api.wordCount(api.projects.value.find((p) => p.id === 'n1')), 9000);
  // 行卡右侧按线展示：小说字数 / 漫画章 / 短剧片段
  assert.equal(api.rowMetric(api.projects.value.find((p) => p.id === 'n1')), '9,000');
  assert.equal(api.rowMetric(api.projects.value.find((p) => p.id === 'c1')), '3 章');
  assert.equal(api.rowMetric(api.projects.value.find((p) => p.id === 'd1')), '2 片段');
});

test('rail filters, sorts and resets to page 1 on any condition change', async () => {
  const { api } = setup({
    API: apiStub({
      '/api/novels': [P('n1', 'Dune', { u: '2026-01-01T00:00:00', w: 100 }), P('n2', 'Anchor', { u: '2026-04-01T00:00:00', w: 3000 })],
      '/api/comics': [P('c1', 'Circe', { u: '2026-03-01T00:00:00', w: 5000, c: 5 })],
      '/api/dramas': [P('d1', '长夜', { u: '2026-02-01T00:00:00', w: 9000, c: 9 })],
    }),
  });
  await api.load();
  assert.equal(api.list.value.map((p) => p.id).join(','), 'n2,c1,d1,n1', 'recent desc');

  api.f.sort = 'name';
  // 中文走 localeCompare('zh')（ICU 版本差异不写死中文次序），这里只锁拉丁字母升序
  assert.equal(api.list.value.length, 4);
  assert.equal(api.list.value.map((p) => p.title).filter((s) => /^[A-Za-z]/.test(s)).join(','), 'Anchor,Circe,Dune');

  api.f.sort = 'words';
  // 混合规模键：小说按字数、漫画/短剧按章节数
  assert.equal(api.list.value.map((p) => p.id).join(','), 'n2,n1,d1,c1');

  api.f.sort = 'recent';
  api.f.q = 'ci'; // 标题包含，忽略大小写
  assert.equal(api.list.value.map((p) => p.id).join(','), 'c1');

  api.f.q = '';
  api.f.kind = 'novel';
  assert.equal(api.list.value.map((p) => p.id).join(','), 'n2,n1');

  api.f.page = 2;
  api.f.kind = 'all';
  api.f.q = 'r'; // Dune? 无 r 的 Dialog… 只匹配 Circe / Anchor / 无
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(api.f.page, 1, '条件变化回第 1 页');
});

test('rail paginates 10 per page and clamps page/pager', async () => {
  const novels = Array.from({ length: 12 }, (_, i) =>
    P('n' + i, '书' + i, { u: `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00`, w: (12 - i) * 100 }),
  );
  const { api } = setup({ API: apiStub({ '/api/novels': novels }) });
  await api.load();
  assert.equal(api.pages.value, 2);
  assert.equal(api.page.value, 1);
  assert.equal(api.rows.value.length, 10);
  api.step(1);
  assert.equal(api.page.value, 2);
  assert.equal(api.rows.value.length, 2);
  api.step(1); // 越过上界钳制
  assert.equal(api.page.value, 2);
  api.step(-1);
  api.step(-1); // 越过下界钳制
  assert.equal(api.page.value, 1);
  // 无项目时 pager 仍显示 1 / 1（原型始终渲染 ‹ 1/1 ›）
  const empty = setup();
  await empty.api.load();
  assert.equal(empty.api.pages.value, 1);
  assert.equal(empty.api.page.value, 1);
  assert.equal(empty.api.rows.value.length, 0);
});

test('row click emits open; kind chip toggles filter back to all', async () => {
  const { api, emitted } = setup({
    API: apiStub({ '/api/comics': [P('c1', '雾港来信', { c: 3 })] }),
  });
  await api.load();
  api.openRow({ id: 'c1', kind: 'comic' });
  assert.equal(JSON.stringify(emitted.at(-1)), JSON.stringify(['open', { line: 'comic', id: 'c1' }]));

  api.f.page = 2;
  api.toggleKind('comic'); // 切到该类型
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(api.f.kind, 'comic');
  assert.equal(api.f.page, 1);
  api.toggleKind('comic'); // 再点同类型 → 全部
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(api.f.kind, 'all');
  api.pickKind('drama'); // chips 直接指定
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(api.f.kind, 'drama');
  assert.equal(api.rows.value.length, 0, '筛选后无匹配');
});

test('daily bar, greeting, task badge and en copy', async () => {
  const { api, ctx } = setup({
    API: apiStub({ '/api/novels': [P('n1', '雾山')] }),
    Tasks: { activeCount: () => 4 },
  });
  await api.load();
  const d = ctx.StUI.state.daily;
  d.chars = 120;
  d.streak = 3;
  delete d.goal; // 真实 StUI.state.daily 无 goal → 回落 cfg.dailyGoal(1000)
  ctx.StUI.state.cfg.dailyGoal = 1000;
  assert.equal(api.dailyGoal.value, 1000);
  assert.equal(api.dailyPct.value, 12);
  assert.equal(api.dailyText.value, '今日 +120 字 · 连写 3 天');
  assert.ok(typeof api.greet.value === 'string' && api.greet.value.length > 0);
  assert.equal(api.running.value, 4, '工单角标取 Tasks.activeCount()');
  // 打卡写入统一走 StUI.addDaily（壳仍调用 railRef.addChars）
  api.addChars(50);
  assert.equal(ctx.StUI.state.daily.chars, 170);
  assert.ok(ctx.localStorage.getItem('ds-studio-v10'), 'StUI 持久化');
  ctx.Tasks.activeCount = () => 0;
  assert.equal(api.running.value, 0, '无运行中任务不显示角标');
  // 打满 100%
  d.chars = 5000;
  assert.equal(api.dailyPct.value, 100);
});

test('rail copies are bilingual via StUI.t (zh / en)', async () => {
  const zh = setup({ API: apiStub({ '/api/novels': [P('n1', '雾山')] }) });
  await zh.api.load();
  assert.equal(zh.api.t.value.empty, '无匹配项目');
  assert.equal(zh.api.t.value.all, '全部');
  assert.equal(zh.api.t.value.newProject, '新建项目');
  assert.equal(zh.api.t.value.theme, '夜 / 昼');
  assert.equal(zh.api.t.value.words, '字数');
  zh.api.f.q = 'zzz';
  assert.equal(zh.api.rows.value.length, 0);

  const en = setup({ store: { lang: 'en' }, API: apiStub({}) });
  await en.api.load();
  assert.equal(en.api.t.value.empty, 'No matching projects');
  assert.equal(en.api.t.value.projects, 'Projects');
  assert.equal(en.api.t.value.search, 'Search projects');
  assert.match(en.api.dailyText.value, /Today \+0 words · 0-day streak/);
});

test('rail uses only the existing studio.css st- classes (no new style block)', () => {
  const src = read('static/spa/js/views/studio-rail.js');
  const tpl = src.slice(src.indexOf('template: `'), src.indexOf('setup(props'));
  for (const cls of [
    'st-rail', 'st-hd', 'st-logo', 'st-bt', 'st-sec',
    'st-plist', 'st-prow', 'st-kt', 'st-t', 'st-w', 'st-on', 'st-ppager',
    'st-daily', 'st-bar',
  ]) {
    assert.ok(tpl.includes(cls), `${cls} 未使用`);
  }
  assert.ok(!tpl.includes('ru-'), '旧版 ru- 类未清理');
  assert.ok(!tpl.includes('<style'), '不得新增样式块');
  const css = read('static/spa/css/studio.css');
  assert.match(css, /\.st-rail\{width:236px/, 'rail 宽度 236');
  for (const sel of ['.st-kt.novel', '.st-kt.comic', '.st-kt.drama', '.st-prow.st-on', '.st-daily .st-bar i']) {
    assert.ok(css.includes(sel), `studio.css 缺 ${sel}`);
  }
});
