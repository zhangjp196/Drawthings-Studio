// Run with: node --test tests/test_studio_overlays.js
// studio v10 三个覆盖层（zen / palette / dialog）落地锁：
// 模板可编译、emits 契约、zen 字数与陈量打卡、palette 分组/过滤/键盘、dialog 四种 kind 的返回值。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const FILES = ['studio-zen', 'studio-palette', 'studio-dialog'];
const plain = (v) => JSON.parse(JSON.stringify(v));

// vm 环境复刻浏览器：vue UMD（含编译器）+ StUI 工具层 + 三个覆盖层组件。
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
    document: { documentElement: { setAttribute() {} }, createElement: () => ({ style: {} }) },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('static/vendor/vue.global.prod.js'), ctx);
  for (const k of ['ref', 'reactive', 'computed', 'watch', 'nextTick']) ctx[k] = ctx.Vue[k];
  ctx.onMounted = () => {};
  ctx.onBeforeUnmount = () => {};
  vm.runInContext(read('static/spa/js/studio-ui.js'), ctx);
  for (const f of FILES) vm.runInContext(read(`static/spa/js/views/${f}.js`), ctx);
  return ctx;
}

test('overlay components compile, register and declare emits', () => {
  const ctx = makeCtx();
  for (const [file, name] of [['studio-zen', 'studioZen'], ['studio-palette', 'studioPalette'], ['studio-dialog', 'studioDialog']]) {
    const comp = ctx.Views[name];
    assert.ok(comp, `${name} missing`);
    assert.ok(Array.isArray(comp.emits), `${name} emits`);
    assert.doesNotThrow(() => ctx.Vue.compile(comp.template), `${file} template`);
  }
  assert.equal(JSON.stringify(ctx.Views.studioZen.emits), JSON.stringify(['save', 'close']));
  assert.equal(JSON.stringify(ctx.Views.studioPalette.emits), JSON.stringify(['jump', 'action']));
  assert.equal(JSON.stringify(ctx.Views.studioDialog.emits), JSON.stringify(['done', 'close']));
});

test('overlays use the v10 css classes and add no global keyboard listener', () => {
  const zen = read('static/spa/js/views/studio-zen.js');
  for (const cls of ['st-zen', 'st-wrap', 'st-t', 'st-su', 'st-foot', 'st-esc']) assert.ok(zen.includes(cls), cls);
  const pal = read('static/spa/js/views/studio-palette.js');
  for (const cls of ['st-pal', 'st-items', 'st-it', 'st-g']) assert.ok(pal.includes(cls), cls);
  const dlg = read('static/spa/js/views/studio-dialog.js');
  for (const cls of ['st-mask', 'st-dlg', 'st-types', 'st-f', 'st-foot', 'st-on']) assert.ok(dlg.includes(cls), cls);
  // Esc / ⌘K 由壳负责：组件不得注册全局监听
  for (const f of FILES) {
    const src = read(`static/spa/js/views/${f}.js`);
    assert.ok(!src.includes('window.addEventListener'), `${f} 不应加全局监听`);
    assert.ok(!src.includes('document.addEventListener'), `${f} 不应加全局监听`);
  }
  assert.ok(!dlg.includes('keydown'), 'dialog 不处理键盘');
});

test('zen: stats, daily delta and one-shot save payload', () => {
  const ctx = makeCtx();
  const emitted = [];
  const api = ctx.Views.studioZen.setup(
    { chapter: { title: 'T', summary: 'S', content: 'abc', target: 10 } },
    { emit: (...a) => emitted.push(a) },
  );
  assert.equal(api.stats.value, '3 / 10 字');
  assert.equal(api.dailyText.value, '今日 +0 字');
  api.save(); // 没改动不 emit
  assert.equal(emitted.length, 0);

  api.onContent({ target: { value: 'abcdefg' } });
  assert.equal(ctx.StUI.state.daily.chars, 4, '正文净增 4 字入打卡');
  assert.equal(api.stats.value, '7 / 10 字');
  assert.equal(api.dailyText.value, '今日 +4 字');

  // 删字不扣打卡；再增记净增（原型行为）
  api.onContent({ target: { value: 'abc' } });
  assert.equal(ctx.StUI.state.daily.chars, 4);
  api.onContent({ target: { value: 'abcde' } });
  assert.equal(ctx.StUI.state.daily.chars, 6);

  api.onField('title', { target: { value: '新标题' } });
  api.onField('summary', { target: { value: '新摘要' } });
  api.save();
  assert.equal(emitted.length, 1);
  assert.deepEqual(plain(emitted[0]), ['save', { title: '新标题', summary: '新摘要', content: 'abcde' }]);
  api.save(); // 已保存不重复
  assert.equal(emitted.length, 1);

  api.close();
  assert.equal(emitted.length, 2);
  assert.deepEqual(plain(emitted[1]), ['close']);
});

test('zen: target falls back to cfg.chapterTarget', () => {
  const ctx = makeCtx();
  const api = ctx.Views.studioZen.setup(
    { chapter: { title: '', summary: '', content: 'abc' } },
    { emit: () => {} },
  );
  assert.equal(api.stats.value, `3 / ${ctx.StUI.state.cfg.chapterTarget} 字`);
});

test('palette: groups, fixed actions, filtering and full-text snippets', () => {
  const ctx = makeCtx();
  const emitted = [];
  const api = ctx.Views.studioPalette.setup(
    {
      chapters: [
        { index: 0, title: '雾港来信', content: '灯塔的灯又亮了。' },
        { index: 1, title: '长夜', content: '守夜人点起灯。' },
      ],
      ideas: [],
      bible: [],
      projects: [{ id: 'p2', title: '雾山' }, { id: 'p3', title: '雪国邮路' }],
      line: 'novel',
    },
    { emit: (...a) => emitted.push(a) },
  );

  // 空查询：节点(2) → 动作(13) → 全文(0) → 项目(2)，共 17 项
  assert.equal(api.items.value.length, 17);
  const groups = plain(api.items.value.map((i) => i.group));
  assert.deepEqual(groups.slice(0, 2), ['节点', '节点']);
  assert.equal(groups[2], '动作');
  assert.equal(groups[14], '动作');
  assert.deepEqual(groups.slice(15), ['项目', '项目']);
  assert.equal(groups.includes('全文'), false, '空查询不出全文组');

  // 动作名固定 13 项（顺序即契约）
  const actions = plain(api.items.value.filter((i) => i.action).map((i) => i.action));
  assert.deepEqual(actions, [
    'add-chapter', 'add-season', 'add-idea', 'gen', 'zen', 'export', 'tasks',
    'micro', 'outline', 'tidy', 'bible', 'new', 'fit',
  ]);

  // 动作触发 action(name)
  api.q.value = '落一章';
  assert.equal(api.items.value.length, 1);
  assert.equal(api.items.value[0].group, '动作');
  api.run();
  assert.deepEqual(plain(emitted.at(-1)), ['action', 'add-chapter']);

  // 全文命中：只出现在有查询词时，带上下文片段，跳章
  api.q.value = '灯';
  assert.equal(api.items.value.length, 2, '两章正文都含“灯”');
  assert.equal(api.items.value[0].group, '全文');
  assert.ok(api.items.value[0].label.startsWith('雾港来信 · '));
  assert.ok(api.items.value[0].label.includes('灯塔的灯'));
  api.runAt(0);
  assert.deepEqual(plain(emitted.at(-1)), ['jump', { type: 'chapter', id: 0 }]);

  // 节点 + 项目；项目标题命中
  api.q.value = '雾';
  assert.deepEqual(plain(api.items.value.map((i) => i.group)), ['节点', '项目']);
  api.runAt(1);
  assert.deepEqual(plain(emitted.at(-1)), ['jump', { type: 'project', id: 'p2' }]);

  // 空态：无结果且不出事件
  api.q.value = 'zzz';
  assert.equal(api.items.value.length, 0);
  const before = emitted.length;
  api.run();
  api.move(1);
  assert.equal(emitted.length, before);
});

test('palette: index clamps, resets on query, jump on click', async () => {
  const ctx = makeCtx();
  const emitted = [];
  const api = ctx.Views.studioPalette.setup(
    {
      chapters: [{ index: 0, title: '第一章' }, { index: 1, title: '第二章' }],
      projects: [],
    },
    { emit: (...a) => emitted.push(a) },
  );
  assert.equal(api.idx.value, 0);
  api.move(-1);
  assert.equal(api.idx.value, 0, '上界钳制');
  api.move(999);
  assert.equal(api.idx.value, 14, '钳制到末项（2 章 + 13 动作）');

  api.runAt(1);
  assert.deepEqual(plain(emitted.at(-1)), ['jump', { type: 'chapter', id: 1 }]);

  // 查询变化重置高亮（watch 异步 flush）
  await new Promise((r) => setTimeout(r, 0));
  api.q.value = '第二章';
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(api.idx.value, 0);
  assert.equal(api.items.value.length, 1);
});

test('dialog: new kind types, defaults and done payload', () => {
  const ctx = makeCtx();
  const emitted = [];
  const api = ctx.Views.studioDialog.setup({ kind: 'new', payload: {} }, { emit: (...a) => emitted.push(a) });
  assert.equal(api.type.value, 'novel');
  assert.equal(api.KINDS.join(','), 'novel,comic,drama');

  api.type.value = 'comic';
  api.title.value = '   ';
  api.origin.value = '  灯塔守夜人  ';
  api.doNew();
  assert.deepEqual(plain(emitted[0]), ['done', { kind: 'comic', title: '未命名', origin: '灯塔守夜人' }]);

  api.title.value = ' 雾港 ';
  api.doNew();
  assert.deepEqual(plain(emitted[1]), ['done', { kind: 'comic', title: '雾港', origin: '灯塔守夜人' }]);
});

test('dialog: note / rename / confirm payloads and close', () => {
  const ctx = makeCtx();
  const emitted = [];
  const note = ctx.Views.studioDialog.setup(
    { kind: 'note', payload: {} },
    { emit: (...a) => emitted.push(a) },
  );
  note.noteText.value = ' 明天写完这一章 ';
  note.doNote();
  assert.deepEqual(plain(emitted.at(-1)), ['done', '明天写完这一章']);

  const ren = ctx.Views.studioDialog.setup(
    { kind: 'rename', payload: { name: '第一卷' } },
    { emit: (...a) => emitted.push(a) },
  );
  assert.equal(ren.name.value, '第一卷');
  ren.name.value = '  第二卷  ';
  ren.doRename();
  assert.deepEqual(plain(emitted.at(-1)), ['done', '第二卷']);

  const conf = ctx.Views.studioDialog.setup(
    { kind: 'confirm', payload: { title: '删除第 3 章？', text: '不可撤销。' } },
    { emit: (...a) => emitted.push(a) },
  );
  assert.equal(conf.confirmTitle.value, '删除第 3 章？');
  assert.equal(conf.confirmText.value, '不可撤销。');
  conf.doConfirm();
  assert.deepEqual(plain(emitted.at(-1)), ['done', true]);

  conf.close();
  assert.deepEqual(plain(emitted.at(-1)), ['close']);
});
