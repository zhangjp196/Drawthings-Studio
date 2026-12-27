// Run with: node --test tests/test_studio_integration.js
// studio v10 接线锁：index.html 资源顺序 / 壳注册全量子组件 / 画布 Vue Flow 写法 / StUI 单例。
// （防「漏注册 = 整页空白」「边不渲染」「全局名误用」三类回归。）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('index.html: vue-flow 依赖 + studio 资源按序加载', () => {
  const s = read('static/spa/index.html');
  const order = [
    'vue-flow/style.css',
    'tokens.css',
    'studio.css',
    '<script defer src="/static/vendor/vue.global.prod.js">',
    '<script defer src="/static/vendor/vue-flow/vue-flow-core.iife.js">',
    'studio-ui.js',
    'views/configs.js',
    'views/top-tabs.js',
    'js/view-loader.js',
    '/static/spa/js/router.js',
    '/static/spa/js/app.js',
  ];
  let prev = -1;
  for (const k of order) {
    const i = s.indexOf(k);
    assert.ok(i > 0, `index.html 缺少 ${k}`);
    assert.ok(i > prev, `${k} 顺序过前`);
    prev = i;
  }
  // studio 视图脚本不再 eager：由 view-loader 的 studio 包按序加载
  const ld = read('static/spa/js/view-loader.js');
  const flow = ['studio-rail.js', 'studio-strip.js', 'studio-canvas.js', 'studio-preview.js', 'studio.js'];
  let p2 = -1;
  for (const k of flow) {
    const i = ld.indexOf(`'${k}'`);
    assert.ok(i > p2, `view-loader studio 包顺序错误：${k}`);
    p2 = i;
  }
  assert.ok(!s.includes('views/studio.js') && !s.includes('views/studio-canvas.js'), 'studio 视图不应在 index.html 预载');
});

test('壳注册全部子组件（漏一个就整页空白）', () => {
  const src = read('static/spa/js/views/studio.js');
  for (const name of ['studio-rail', 'studio-strip', 'studio-canvas', 'studio-preview', 'studio-sheet', 'studio-zen', 'studio-palette', 'studio-dialog']) {
    assert.ok(src.includes(`'${name}'`), `studio.js 未注册 ${name}`);
  }
  assert.ok(src.includes('Views.studioCanvas'), '壳未引用画布组件');
});

test('画布：VueFlowCore 局部注册 + Handle + default 边', () => {
  const src = read('static/spa/js/views/studio-canvas.js');
  assert.ok(src.includes('VueFlowCore'), '画布未用 vendor 全局');
  assert.ok(src.includes('components: {') && src.includes('VueFlow: VFC.VueFlow'), 'VueFlow 未局部注册');
  assert.ok(src.includes('type="target"') && src.includes('type="source"'), '自定义节点缺 Handle');
  assert.ok(/type: 'default'/.test(src), '边类型应为 default');
  assert.ok(!/type: 'bezier'/.test(src), 'bezier 类型不存在');
  assert.ok(read('static/spa/js/views/studio-preview.js').includes('class="st-preview"'), '缺成稿预览组件');
  assert.ok(read('static/spa/js/views/studio.js').includes('studio-preview'), '壳未接入成稿预览');
  const shell = read('static/spa/js/views/studio.js');
  assert.ok(shell.includes('goMicro') && shell.includes("router.push('/micro')"), '微创作入口应跳完整管理页');
  assert.ok(!shell.includes("openSheet('micro')"), '微创作不应再塞进小型 sheet');
  assert.ok(shell.includes('goSettings') && shell.includes("st-open-settings"), '设置应以覆盖层打开原配置管理内容（不换页）');
  assert.ok(!src.includes('IdeaNode'), '灵感节点应已移除');
});

test('StUI 单例：双语 t / 打卡 / 持久化', () => {
  const src = read('static/spa/js/studio-ui.js');
  assert.ok(src.includes('window.StUI'), '未挂全局');
  for (const k of ['function t(', 'addDaily', 'persist', 'fmtT', 'unit']) {
    assert.ok(src.includes(k), `studio-ui 缺少 ${k}`);
  }
});

test('三个后端线对称：存版本路由齐', () => {
  for (const f of ['services/api_novel.py', 'services/api_comic.py', 'services/api_drama.py']) {
    const s = read(f);
    assert.ok(s.includes('async def save_version'), `${f} 缺 save_version`);
    assert.ok(s.includes('chapters/{index}/versions"'), `${f} 缺路由`);
  }
});

test('旧页面深链保留：router 仍挂 project-* 视图', () => {
  const s = read('static/spa/js/router.js');
  for (const k of ['projectNovel', 'projectComic', 'projectDrama']) {
    assert.ok(s.includes(k), `router 丢了 ${k}`);
  }
});

test('夹具可编译：preview 引用的视图文件全部存在', () => {
  const fx = read('prototype/studio-preview.html');
  const srcs = [...fx.matchAll(/src="(\.\.\/static\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(srcs.length >= 8, '夹具脚本数不足');
  for (const rel of srcs) {
    assert.ok(fs.existsSync(path.join(root, 'prototype', rel)), `夹具缺文件 ${rel}`);
  }
});

test('studio 工作台 URL 深链：/?line=&project= 优先于 localStorage，且 LINES 先于 readSel 求值', () => {
  const src = read('static/spa/js/views/studio.js');
  assert.ok(src.includes('readQuerySel'), '缺少 URL query 读取');
  assert.ok(src.includes("q.get('line')") && src.includes("q.get('project')"), '深链参数应为 line/project');
  assert.ok(src.includes('R.replace({ path: \'/\', query: next'), '选择变化应同步到 URL query');
  const li = src.indexOf("const LINES = ['novel', 'comic', 'drama'];");
  const si = src.indexOf('const sel = ref(readSel());');
  assert.ok(li > 0 && si > li, 'LINES 必须在 sel=ref(readSel()) 之前声明（否则 TDZ 导致深链被 catch 吞掉）');
  const ri = src.indexOf('function readQuerySel()');
  assert.ok(ri > li, 'readQuerySel 应可访问 LINES');
});


test('懒加载完整性：所有视图脚本都被 view-loader 的某个路由包覆盖（configs/top-tabs 为全局 eager 例外）', () => {
  const ld = read('static/spa/js/view-loader.js');
  const bundles = [...ld.matchAll(/'([\w-]+\.js)'/g)].map((m) => m[1]);
  const inBundles = new Set(bundles);
  const files = fs.readdirSync(path.join(root, 'static/spa/js/views')).filter((f) => f.endsWith('.js'));
  for (const f of files) {
    if (f === 'configs.js' || f === 'top-tabs.js') continue;
    assert.ok(inBundles.has(f), `视图脚本未纳入任何懒加载包：${f}`);
  }
  const html = read('static/spa/index.html');
  const eagerViews = [...html.matchAll(/js\/views\/([\w-]+\.js)/g)].map((m) => m[1]).sort();
  assert.deepEqual(eagerViews, ['configs.js', 'top-tabs.js'], 'index.html 仅允许 configs/top-tabs 两个 eager 视图');
});
