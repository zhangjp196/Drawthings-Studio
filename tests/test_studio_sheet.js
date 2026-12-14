// Run with: node --test tests/test_studio_sheet.js
// studio v10 右抽屉 sheet（C）落地锁：
// 八模式分支可编译 / emits 契约 / edit 三线保存路由 / 版本与 diff / 灵感 / 设定集 / 工单 / 导出 / 设置 / 微创作。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
// vm 上下文里的对象与主 realm 原型不同：deepStrictEqual 会误判，统一 JSON 归一后比较。
const eq = (a, b) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b);
const tick = () => new Promise((r) => setTimeout(r, 0));

function harness(opts) {
  const noGlobals = !!(opts && opts.noGlobals);
  const store = new Map();
  const ctx = {
    console,
    setTimeout,
    clearTimeout,
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} },
    Blob: function Blob() {},
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    document: {
      documentElement: { classList: { contains: () => false, toggle: () => {} }, setAttribute() {} },
      body: { appendChild: () => {} },
      createElement: () => ({ style: {}, click: () => {}, remove: () => {} }),
      title: '',
    },
    confirm: () => true,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('static/vendor/vue.global.prod.js'), ctx);
  // 与 router.js 相同：把 Vue 组合式 API 暴露为全局（noGlobals 时故意不挂，验证组件自带解构）。
  if (!noGlobals) {
    for (const k of ['ref', 'reactive', 'computed', 'watch', 'onMounted', 'onBeforeUnmount', 'nextTick']) ctx[k] = ctx.Vue[k];
  }
  vm.runInContext(read('static/spa/js/i18n.js'), ctx);
  vm.runInContext(read('static/spa/js/studio-ui.js'), ctx);

  const calls = [];
  const rec = (m, u, b) => calls.push(b === undefined ? [m, u] : [m, u, b]);
  ctx.API = {
    get: async (u) => { rec('GET', u); return { versions: [] }; },
    post: async (u, b) => { rec('POST', u, b); return { ok: true, id: 1 }; },
    patch: async (u, b) => { rec('PATCH', u, b); return { ok: true }; },
    del: async (u) => { rec('DEL', u); return { ok: true }; },
    download: async (u) => { rec('DOWNLOAD', u); },
  };
  ctx.Tasks = { store: { jobs: {}, order: [] }, refresh: () => {}, cancel: async () => {} };
  vm.runInContext(read('static/spa/js/views/studio-sheet.js'), ctx);
  return { ctx, comp: ctx.Views.studioSheet, calls, store };
}

// 不挂 window.ref/computed/...：组件必须在 IIFE 顶部从 Vue 解构（否则浏览器整块不渲染）。
test('component computes without router.js globals (Vue destructured at file top)', () => {
  const h = harness({ noGlobals: true });
  assert.equal(typeof h.ctx.ref, 'undefined');
  const props = {
    mode: 'edit', chapter: NOVEL.chapters[0], project: NOVEL.project, line: 'novel',
    seasons: NOVEL.seasons, chapters: NOVEL.chapters, ideas: [], bible: [],
  };
  let st = null;
  assert.doesNotThrow(() => { st = h.comp.setup(props, { emit: () => {} }); });
  assert.equal(st.stats.value.len, 7);
  assert.equal(st.headTitle.value, '潮水来信');
  assert.equal(h.comp.template.trim().startsWith('<aside class="st-sheet"'), true);
  const src = read('static/spa/js/views/studio-sheet.js');
  assert.match(src, /const \{ ref, reactive, computed, watch, onBeforeUnmount \} = Vue;/);
});

function setup(opts) {
  const h = harness();
  const events = [];
  const props = Object.assign(
    { mode: '', chapter: null, project: null, line: '', seasons: null, chapters: null, ideas: null, bible: null },
    (opts && opts.props) || {},
  );
  if (opts && opts.before) opts.before(h);
  const st = h.comp.setup(props, { emit: (...a) => events.push(a) });
  return { ...h, st, props, events };
}

const NOVEL = {
  project: { id: 'p1', kind: 'novel', title: '雾港来信' },
  line: 'novel',
  seasons: [{ id: 's1', title: '第一季 · 潮水' }],
  chapters: [
    { index: 0, season_id: 's1', title: '潮水来信', summary: '第七封信没有署名。', content: '海雾漫过栈桥。', status: 'done' },
    { index: 1, season_id: 's1', title: '母亲的抽屉', summary: '六封信，缺第七封。', content: '' },
    { index: 2, season_id: 's1', title: '邮差的证词', summary: '老邮差记得那封信。', content: '' },
  ],
};

test('sheet shape: eight mode branches, emits, props, micro-chat getter', () => {
  const { comp, ctx } = harness();
  assert.ok(comp, 'Views.studioSheet missing');
  eq(comp.emits, ['close', 'mutated', 'zen', 'gen', 'review', 'export']);
  assert.ok('MicroChat' in comp.components, 'micro-chat must be registered lazily');
  assert.equal(typeof Object.getOwnPropertyDescriptor(comp.components, 'MicroChat').get, 'function');
  assert.doesNotThrow(() => ctx.Vue.compile(comp.template), 'template must compile');
  for (const m of ['edit', 'tasks', 'export', 'set', 'micro', 'idea', 'ver', 'bible']) {
    assert.match(comp.template, new RegExp(`v-(if|else-if)="mode === '${m}'"`), `mode ${m} branch`);
  }
  for (const p of ['mode', 'chapter', 'project', 'line', 'seasons', 'chapters', 'ideas', 'bible']) {
    assert.ok(p in comp.props, `missing prop ${p}`);
  }
  // 顶层就是原型 .sheet，复用 studio.css；不引入私有样式 / 全局键盘监听
  assert.match(comp.template.trim(), /^<aside class="st-sheet"/);
  for (const cls of ['st-hd', 'st-bd', 'st-wstats', 'st-wbar', 'st-wsel', 'st-tbar', 'st-acts',
    'st-vrow', 'st-diffbox', 'st-rev', 'st-tmr', 'st-setsec', 'st-lrow', 'st-prev', 'st-notes', 'st-note',
    'st-tgt']) {
    assert.ok(comp.template.includes(cls), `template misses .${cls}`);
  }
  assert.ok(!comp.template.includes('class="sh-'), 'must not keep legacy .sh- classes');
  const src = read('static/spa/js/views/studio-sheet.js');
  assert.ok(!src.includes("addEventListener('keydown'"), 'component must not listen for global keys');
  assert.ok(!src.includes('document.addEventListener'), 'component must not bind document listeners');
});

test('edit (novel): wstats / 版式条 / 进度 / acts 一排按钮 / 版本 / 备注流', async () => {
  const { comp } = harness();
  assert.ok(comp.template.includes('class="st-notes"'));
  assert.ok(comp.template.includes('class="st-tmr"'));
  assert.ok(comp.template.includes("['w-' + type.f, type.ind ? 'st-ind' : '']"));
  assert.ok(comp.template.includes(':style="{ lineHeight: type.lh }"'));
  assert.ok(comp.template.includes(':style="{ width: pct + \'%\' }"'));
  for (const key of ['生成', '重写', '扩写', '续写', '沉浸', '完成', '存版本', '评审', '模板', '留明日', '删除']) {
    assert.ok(comp.template.includes(`t('${key}'`), `acts missing ${key}`);
  }
  for (const kind of ['generate', 'rewrite', 'expand', 'continue']) {
    assert.ok(comp.template.includes(`onGen('${kind}')`), `gen kind ${kind}`);
  }

  const { ctx, st, events, calls } = setup({
    props: { mode: 'edit', chapter: NOVEL.chapters[0], ...NOVEL },
  });
  await tick();
  eq(st.stats.value, { len: 7, paras: 1, sent: 1, avg: 7 });
  assert.equal(st.target.value, 1200);
  assert.equal(st.pct.value, 1);
  assert.equal(st.text.value, '海雾漫过栈桥。');

  // 字距/行距/缩进走 StUI.state.type（全局持久化）
  st.setFont('mono');
  assert.equal(ctx.StUI.state.type.f, 'mono');
  st.setLh({ target: { value: '2.4' } });
  assert.equal(ctx.StUI.state.type.lh, 2.4);
  const ind = ctx.StUI.state.type.ind;
  st.toggleInd();
  assert.equal(ctx.StUI.state.type.ind, !ind);

  st.form.title = '新题';
  st.form.summary = '新摘';
  st.form.content = '新文';
  await st.saveEdit();
  const patch = calls.find((c) => c[0] === 'PATCH');
  assert.equal(patch[1], '/api/novels/p1/seasons/s1');
  eq(patch[2].chapters, [
    { title: '新题', summary: '新摘', content: '新文' },
    { title: '母亲的抽屉', summary: '六封信，缺第七封。', content: '' },
    { title: '邮差的证词', summary: '老邮差记得那封信。', content: '' },
  ]);
  eq(events.filter((e) => e[0] === 'mutated'), [['mutated']]);
});

test('edit (comic/drama): 正文走 POST edit/{季内序号}，标题/摘要走 PATCH seasons', async () => {
  const chapter = { index: 3, season_id: 's1', title: '第2话 · 雾都', summary: '旧摘要', prompt: '旧提示词', negative_prompt: '低清' };
  const props = {
    mode: 'edit', line: 'comic', project: { id: 'c1', kind: 'comic', title: '齿轮城' },
    chapter,
    seasons: [{ id: 's1', title: '第一卷' }],
    chapters: [
      { index: 1, season_id: 's1', title: '第1话 · 发条心', summary: '开场', prompt: 'p1' },
      { index: 3, season_id: 's1', title: '第2话 · 雾都', summary: '旧摘要', prompt: '旧提示词' },
    ],
  };
  const { st, calls } = setup({ props });
  await tick();
  assert.equal(st.text.value, '旧提示词');
  st.form.prompt = '新提示词';
  st.form.title = '第2话 · 新雾都';
  await st.saveEdit();
  const post = calls.find((c) => c[0] === 'POST');
  assert.equal(post[1], '/api/comics/c1/edit/1'); // 季内序号，不是扁平 index
  eq(post[2], { season_id: 's1', prompt: '新提示词', negative_prompt: '低清' });
  const patch = calls.find((c) => c[0] === 'PATCH');
  assert.equal(patch[1], '/api/comics/c1/seasons/s1');
  eq(patch[2].chapters, [
    { title: '第1话 · 发条心', summary: '开场' },
    { title: '第2话 · 新雾都', summary: '旧摘要' },
  ]);
});

test('back-compat: 旧壳 ctx 签名（ctx.line/project/detail + idea/entry）仍可用', async () => {
  const { st, calls } = setup({
    props: {
      mode: 'edit',
      ctx: {
        line: 'novel',
        project: { id: 'p9', kind: 'novel', title: '旧壳' },
        detail: {
          seasons: [{ id: 'ss', title: '第一季' }],
          chapters: [{ index: 0, season_id: 'ss', title: '旧章', summary: '旧摘', content: '旧文' }],
          ideas: [], bible: [],
        },
      },
      chapter: { index: 0, season_id: 'ss', title: '旧章', summary: '旧摘', content: '旧文' },
    },
  });
  await tick();
  assert.equal(st.seasons.value.length, 1);
  assert.equal(st.line.value, 'novel');
  st.form.title = '改后';
  await st.saveEdit();
  const patch = calls.find((c) => c[0] === 'PATCH');
  assert.equal(patch[1], '/api/novels/p9/seasons/ss');
});

test('versions: 列表 GET / 存版本 POST {text} / diff 公共前后缀 / 恢复 POST', async () => {
  const chapter = NOVEL.chapters[0];
  const { st, events, calls } = setup({
    props: { mode: 'edit', chapter, ...NOVEL },
    before: (h) => {
      h.ctx.API.get = async (u) => {
        callsPush(h.calls, ['GET', u]);
        return { versions: [{ id: 11, ts: '晨稿 09:12', text: '海雾X' }, { id: 12, ts: '午稿 14:20', text: '海雾漫过' }] };
      };
    },
  });
  await tick();
  const get = calls.find((c) => c[0] === 'GET');
  assert.equal(get[1], '/api/novels/p1/chapters/0/versions');
  assert.equal(st.versions.value.length, 2);

  st.openDiff(0);
  assert.ok(st.diffRows.value, 'diff must be computed');
  assert.equal(st.diffRows.value.version.id, 11);
  assert.equal(st.diffRows.value.old.pre, '海雾');
  assert.equal(st.diffRows.value.old.mid, 'X');
  assert.equal(st.diffRows.value.now.mid, '漫过栈桥。');
  assert.equal(st.diffRows.value.now.post, '');

  calls.length = 0;
  await st.saveVer();
  const post = calls.find((c) => c[0] === 'POST');
  assert.equal(post[1], '/api/novels/p1/chapters/0/versions');
  eq(post[2], { text: '海雾漫过栈桥。' });

  calls.length = 0;
  await st.restoreVer({ id: 12 });
  assert.equal(calls[0][0], 'POST');
  assert.equal(calls[0][1], '/api/novels/p1/chapters/0/versions/12/restore');
  eq(events.filter((e) => e[0] === 'mutated'), [['mutated']]);
});

test('diff follows the prototype algorithm (common prefix/suffix only)', () => {
  const { st } = setup({ props: { mode: 'edit', chapter: NOVEL.chapters[0], ...NOVEL } });
  assert.equal(st.diffRows.value, null); // 未选版本 → 无 diff
  st.form.content = 'abcdYfgh';
  st.versions.value = [{ id: 1, ts: 't', text: 'abcdXfgh' }];
  st.openDiff(0);
  const row = st.diffRows.value;
  assert.equal(row.old.pre, 'abcd');
  assert.equal(row.old.mid, 'X');
  assert.equal(row.old.post, 'fgh');
  assert.equal(row.now.pre, 'abcd');
  assert.equal(row.now.mid, 'Y');
  assert.equal(row.now.post, 'fgh');
});

test('idea: 保存 POST text / 删除 DELETE（含 close）', async () => {
  const { st, events, calls } = setup({
    props: {
      mode: 'idea', line: 'comic', project: { id: 'p1', kind: 'comic', title: 'T' },
      idea: { id: 9, text: '反转' }, ideas: [{ id: 9, text: '反转' }],
    },
  });
  assert.equal(st.ideaText.value, '反转');
  st.ideaText.value = '改后';
  await st.saveIdea();
  eq(calls, [['POST', '/api/comics/p1/ideas/9', { text: '改后' }]]);
  eq(events, [['mutated'], ['close']]);

  const del = setup({
    props: {
      mode: 'idea', line: 'drama', project: { id: 'p2', kind: 'drama', title: 'T' },
      idea: { id: 4, text: 'x' }, ideas: [{ id: 4, text: 'x' }],
    },
  });
  await del.st.delIdea();
  eq(del.calls, [['DEL', '/api/dramas/p2/ideas/4']]);
  eq(del.events, [['mutated'], ['close']]);
});

test('bible: GET 列表 / 新增 / 修改 / 删除（人物·世界·物件三档）', async () => {
  const { st, events, calls } = setup({
    props: {
      mode: 'bible', line: 'novel', project: { id: 'p1', kind: 'novel', title: 'T' },
      bible: [{ id: 2, kind: '人物', name: '林晚', note: '归乡者' }],
      entry: { id: 2, kind: '人物', name: '林晚', note: '归乡者' },
    },
    before: (h) => {
      h.ctx.API.get = async (u) => {
        callsPush(h.calls, ['GET', u]);
        return { bible: [{ id: 2, kind: '人物', name: '林晚', note: '归乡者' }] };
      };
    },
  });
  await tick();
  assert.equal(calls[0][1], '/api/novels/p1/bible');
  assert.equal(st.bibleRows.value.length, 1);
  assert.equal(st.bibleForm.id, 2); // entry 传入时自动选中
  eq(['人物', '世界', '物件'], JSON.parse(JSON.stringify(st.BIBLE_TYPES)));
  assert.equal(st.typeLabel('世界'), '世界');

  st.selectEntry({ id: 2, kind: '世界', name: '雾港', note: '港口' });
  assert.equal(st.bibleForm.type, '世界');
  st.bibleForm.name = '雾港改';
  await st.saveBible();
  const upd = calls.find((c) => c[0] === 'POST' && c[1] === '/api/novels/p1/bible/2');
  assert.equal(upd[2].name, '雾港改');
  assert.equal(upd[2].kind, '世界');
  assert.equal(upd[2].type, '世界');
  assert.equal(upd[2].note, '港口');

  st.newBible();
  assert.equal(st.bibleForm.id, null);
  st.bibleForm.name = '老邮差';
  st.bibleForm.type = '人物';
  st.bibleForm.note = '记得每一封信';
  await st.saveBible();
  const add = calls.filter((c) => c[0] === 'POST' && c[1] === '/api/novels/p1/bible').pop();
  assert.equal(add[2].name, '老邮差');

  // 兼容壳传入的 entry（palette 跳转定位到具体条目）
  st.selectEntry({ id: 5, kind: '物件', name: '第七封信', note: '' });
  await st.delBible();
  const del = calls.find((c) => c[0] === 'DEL');
  assert.equal(del[1], '/api/novels/p1/bible/5');
  assert.ok(events.some((e) => e[0] === 'mutated'));
});

test('tasks: 读 window.Tasks 列表 / 进度条与百分比 / 取消', async () => {
  const { ctx, st } = setup({ props: { mode: 'tasks', line: 'novel', project: { id: 'p1' } } });
  ctx.Tasks.store.jobs = {
    j1: { id: 'j1', status: 'running', kind: 'gen', title: '生成第 3 章', note: '3/10 第三章' },
    j2: { id: 'j2', status: 'done', kind: 'plan', title: '规划', note: '完成' },
  };
  ctx.Tasks.store.order = ['j1', 'j2'];
  assert.equal(st.taskJobs.value.length, 2);
  assert.equal(st.taskPct(st.taskJobs.value[0]), 30);
  assert.equal(st.taskPct(st.taskJobs.value[1]), 100);
  const cancelled = [];
  ctx.Tasks.cancel = async (id) => cancelled.push(id);
  await st.cancelTask(st.taskJobs.value[0]);
  eq(cancelled, ['j1']);
});

test('export: 原型预览拼法 / novel text export · comic zip+pdf · drama zip+video', async () => {
  const novel = setup({ props: { mode: 'export', ...NOVEL } });
  const preview = novel.st.exportText.value;
  assert.ok(preview.startsWith('# 雾港来信\n'));
  assert.ok(preview.includes('\n## 第一季 · 潮水\n'));
  assert.ok(preview.includes('\n### 1. 潮水来信\n海雾漫过栈桥。\n'));
  assert.ok(preview.includes('\n### 3. 邮差的证词\n（未写）\n'));
  await novel.st.downloadTxt();
  eq(novel.calls, [['DOWNLOAD', '/api/novels/p1/text/export']]);
  eq(novel.events, [['export']]);

  const comic = setup({
    props: {
      mode: 'export', line: 'comic', project: { id: 'c1', kind: 'comic', title: '齿轮城' },
      seasons: [{ id: 's1', title: '第一卷' }],
      chapters: [{ index: 0, season_id: 's1', title: '第1话', prompt: '发条心' }],
    },
  });
  await comic.st.downloadTxt();
  await comic.st.downloadPdf();
  eq(comic.calls, [
    ['DOWNLOAD', '/api/comics/c1/export/zip'],
    ['DOWNLOAD', '/api/comics/c1/export/pdf'],
  ]);

  const drama = setup({
    props: {
      mode: 'export', line: 'drama', project: { id: 'd1', kind: 'drama', title: '反向时空' },
      seasons: [{ id: 'e1', title: '第一集' }],
      chapters: [{ index: 0, season_id: 'e1', title: '片段1', prompt: '倒带' }],
    },
  });
  await drama.st.downloadTxt();
  await drama.st.downloadVideo();
  eq(drama.calls, [
    ['DOWNLOAD', '/api/dramas/d1/export/zip'],
    ['DOWNLOAD', '/api/dramas/d1/export/video'],
  ]);
});

test('set: /api/configs 读模型端点温度，保存写入 StUI.state.cfg 与每日目标', async () => {
  const h = setup({
    props: { mode: 'set', line: 'novel', project: { id: 'p1' } },
    before: (h2) => {
      h2.ctx.API.get = async (u) => {
        callsPush(h2.calls, ['GET', u]);
        return { llm_items: [{ id: 'c1', name: 'gpt-5.2', base_url: 'https://api.x/v1', temperature: 0.7 }] };
      };
    },
  });
  await tick();
  assert.equal(h.calls[0][1], '/api/configs');
  assert.equal(h.st.set.model, 'gpt-5.2');
  assert.equal(h.st.set.endpoint, 'https://api.x/v1');
  assert.equal(h.st.set.temp, '0.7');
  assert.ok(h.st.tempOptions.value.includes('0.7'));

  h.st.set.chapterTarget = 1500;
  h.st.set.dailyGoal = 800;
  h.st.set.autoVer = false;
  h.st.saveSettings();
  assert.equal(h.ctx.StUI.state.cfg.chapterTarget, 1500);
  assert.equal(h.ctx.StUI.state.cfg.dailyGoal, 800);
  assert.equal(h.ctx.StUI.state.cfg.autoVer, false);
  assert.equal(h.ctx.StUI.state.daily.goal, 800);
  const saved = JSON.parse(h.store.get('ds-studio-v10'));
  assert.equal(saved.cfg.chapterTarget, 1500);
});

test('micro: 最近作品 → 最新会话 → 规范化消息；无会话可新建', async () => {
  const queue = [
    { works: [{ id: 'w1' }] },
    { work: { id: 'w1', work_kind: 'novel' }, sessions: [{ id: 's1', title: 'x' }] },
    { messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'yo', media_url: '/m.png' }] },
  ];
  const h = setup({
    props: { mode: 'micro', line: 'novel', project: { id: 'p1' } },
    before: (h2) => {
      h2.ctx.API.get = async (u) => {
        callsPush(h2.calls, ['GET', u]);
        return queue.shift();
      };
    },
  });
  await tick();
  await tick();
  await tick();
  assert.equal(h.st.micro.work.id, 'w1');
  assert.equal(h.st.micro.sid, 's1');
  assert.equal(h.st.micro.msgs.length, 2);
  assert.equal(h.st.micro.msgs[1].blocks.length, 2);
  assert.equal(h.st.microNovel.value, true);

  const empty = setup({
    props: { mode: 'micro', line: 'novel', project: { id: 'p1' } },
    before: (h2) => {
      h2.ctx.API.get = async (u) => {
        callsPush(h2.calls, ['GET', u]);
        if (u === '/api/micro?page=1&size=1') return { works: [{ id: 'w2' }] };
        return { work: { id: 'w2', work_kind: 'novel' }, sessions: [] };
      };
    },
  });
  await tick();
  await tick();
  assert.equal(empty.st.micro.sid, '');
  await empty.st.createSession();
  const post = empty.calls.find((c) => c[0] === 'POST');
  assert.equal(post[1], '/api/micro/w2/sessions');
});

test('emits: zen / review / gen 交壳处理（不自己跑任务）', () => {
  const { st, events } = setup({ props: { mode: 'edit', chapter: NOVEL.chapters[0], ...NOVEL } });
  st.onZen();
  st.onReview();
  st.onGen('rewrite');
  eq(events, [
    ['zen', JSON.parse(JSON.stringify(NOVEL.chapters[0]))],
    ['review', JSON.parse(JSON.stringify(NOVEL.chapters[0]))],
    ['gen', { chapter: JSON.parse(JSON.stringify(NOVEL.chapters[0])), kind: 'rewrite' }],
  ]);
  const src = read('static/spa/js/views/studio-sheet.js');
  assert.ok(!src.includes('Tasks.run('), 'sheet must not run generation tasks itself');
});

test('empty guards: 无项目 / 无章节 / 无任务 / 无作品都不抛错', async () => {
  for (const mode of ['edit', 'ver', 'idea', 'bible', 'tasks', 'export', 'set', 'micro']) {
    const { st } = setup({ props: { mode } });
    assert.doesNotThrow(() => st.headTitle.value);
    assert.doesNotThrow(() => st.exportText.value);
    assert.doesNotThrow(() => st.taskJobs.value);
    await tick();
  }
});

// 测试内 API 桩会把调用记录进 harness.calls；这里提供一个不依赖闭包变量的收集器。
function callsPush(list, row) { list.push(row); }
