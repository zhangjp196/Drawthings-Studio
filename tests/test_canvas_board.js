// Run with: node --test tests/test_canvas_board.js
// 画布板落地锁：组件可编译 / 缩放 clamp / position 事件；三线视图接线；index 注册；i18n 双语键。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('canvas board compiles and clamps zoom 0.3-2.5', () => {
  const ctx = { console };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('static/vendor/vue.global.prod.js'), ctx);
  vm.runInContext(read('static/spa/js/views/canvas-board.js'), ctx);
  const comp = ctx.Views.canvasBoard;
  assert.ok(comp);
  assert.doesNotThrow(() => ctx.Vue.compile(comp.template));
  assert.match(comp.methods.onWheel.toString(), /Math\.max\(0\.3, Math\.min\(2\.5/);
  assert.match(comp.methods.nodeUp.toString(), /\$emit\('position'/);
  assert.match(comp.methods.fit.toString(), /Math\.min\(1\.4/);
});

test('three project views wire canvas tab and position save', () => {
  const rows = [
    ['project-novel', 'novel.tabCanvas', '/api/novels/'],
    ['project-comic', 'p.tabCanvas', '/api/comics/'],
    ['project-drama', 'd.tabCanvas', '/api/dramas/'],
  ];
  for (const [file, key, url] of rows) {
    const src = read(`static/spa/js/views/${file}.js`);
    assert.match(src, /name="canvas"/);
    assert.ok(src.includes(`I18N.t('${key}')`), `${file} missing tab label ${key}`);
    assert.match(src, /'canvas-board': Views\.canvasBoard/);
    assert.ok(src.includes(`${url}\${props.id}/chapters/\${p.index}/position`), `${file} missing position save`);
    assert.ok(src.includes(`${url}\${props.id}/ideas`), `${file} missing ideas save`);
    assert.ok(src.includes(':ideas="data.ideas || []"'), `${file} missing ideas prop`);
    assert.ok(src.includes('@versions="openVersions"'), `${file} missing versions wiring`);
    assert.ok(src.includes(`/chapters/\${ch.index}/versions`), `${file} missing versions fetch`);
  }
});

test('chapter cards emit versions event', () => {
  for (const f of ['chapter-card-novel', 'chapter-card-comic', 'chapter-card-drama']) {
    const src = read(`static/spa/js/views/${f}.js`);
    assert.match(src, /emits: \[[^\]]*'versions'\]/);
    assert.ok(src.includes(`$emit('versions', chapter)`), `${f} missing versions emit`);
  }
});

test('canvas board registered in index.html and i18n keys present twice', () => {
  const html = read('static/spa/index.html');
  assert.match(read('static/spa/js/view-loader.js'), /canvas-board\.js/);
  assert.ok(!html.includes('views/canvas-board.js'), '视图脚本应由路由懒加载');
  const i18n = read('static/spa/js/i18n.js');
  for (const k of ['novel.tabCanvas', 'p.tabCanvas', 'd.tabCanvas']) {
    const hits = i18n.match(new RegExp(`'${k.replace('.', '\\.')}'`, 'g')) || [];
    assert.equal(hits.length, 2, `${k} zh+en`);
  }
});

test('idea composer, drag and minimap behave', () => {
  const ctx = { console };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('static/vendor/vue.global.prod.js'), ctx);
  vm.runInContext(read('static/spa/js/views/canvas-board.js'), ctx);
  const comp = ctx.Views.canvasBoard;
  const emitted = [];
  const vm2 = {
    chapters: [{ index: 0, x: 10, y: 10 }],
    ideas: [{ id: 7, x: 40, y: 20, text: 'a' }],
    tx: 0, ty: 0, z: 1, stageW: 400, stageH: 300, composer: null,
    $emit: (...a) => emitted.push(a),
    $refs: { stage: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }) } },
  };
  const box = comp.computed.mmBox.call(vm2);
  assert.ok(box && box.w > 0 && box.h > 0);
  vm2.mmBox = box;
  const view = comp.computed.mmView.call(vm2);
  assert.match(view.width, /%$/);
  comp.methods.stageDbl.call(vm2, { target: { closest: () => null }, clientX: 100, clientY: 80 });
  assert.ok(vm2.composer && Math.abs(vm2.composer.x - 100) < 1e-9 && Math.abs(vm2.composer.y - 80) < 1e-9);
  vm2.composer.text = '  new  ';
  comp.methods.confirmIdea.call(vm2);
  assert.equal(JSON.stringify(emitted.at(-1)), JSON.stringify(['idea-add', { text: 'new', x: 100, y: 80 }]));
  assert.equal(vm2.composer, null);
  const idea = vm2.ideas[0];
  comp.methods.ideaDown.call(vm2, { clientX: 0, clientY: 0, currentTarget: { setPointerCapture() {} }, pointerId: 1, preventDefault() {} }, idea);
  comp.methods.ideaMove.call(vm2, { clientX: 25, clientY: 12 });
  comp.methods.ideaUp.call(vm2);
  assert.equal(JSON.stringify(emitted.at(-1)), JSON.stringify(['idea-move', { id: 7, x: 65, y: 32 }]));
  comp.methods.delIdea.call(vm2, idea);
  assert.equal(JSON.stringify(emitted.at(-1)), JSON.stringify(['idea-del', { id: 7 }]));
  assert.match(comp.template, /canvas-composer/);
  assert.match(comp.template, /canvas-minimap/);
  assert.match(comp.template, /@click\.stop="delIdea/);
});

test('canvas board v10 upgrade: season frames, edges, tidy, minimap jump, idea-edit/open emits', () => {
  const ctx = { console };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('static/vendor/vue.global.prod.js'), ctx);
  vm.runInContext(read('static/spa/js/views/canvas-board.js'), ctx);
  const comp = ctx.Views.canvasBoard;
  // 新 prop / 新 emits
  assert.equal(comp.props.seasons.type.name, 'Array');
  assert.equal(comp.props.seasons.default().length, 0);
  for (const ev of ['open', 'season-rename', 'idea-edit', 'tidy']) {
    assert.ok(comp.emits.includes(ev), `missing emit ${ev}`);
  }
  const emitted = [];
  const seasons = [
    { id: 's1', title: '第一幕' },
    { id: 's2', title: '第二幕' },
  ];
  const chapters = [
    { index: 0, season_id: 's1', status: 'done', x: 70, y: 80 },
    { index: 1, season_id: 's1', status: 'running', x: 70, y: 212 },
    { index: 2, season_id: 's2', status: 'pending', x: 500, y: 80 },
    { index: 3, season_id: 's2', status: 'pending', x: 500, y: 212 },
  ];
  const vm3 = {
    chapters, ideas: [], seasons,
    tx: 0, ty: 0, z: 1, stageW: 400, stageH: 300, composer: null,
    $emit: (...a) => emitted.push(a),
    $refs: {
      stage: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }) },
      mini: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 150, height: 100 }) },
    },
  };
  vm3.isRunning = comp.methods.isRunning; // 计算内调用方法：模拟 Vue 实例绑定
  // 季框包围盒：季内章节 min/max + 节点 176×98 + 边距 26/36（v10 数值）
  const frames = comp.computed.seasonFrames.call(vm3);
  assert.equal(frames.length, 2);
  assert.equal(JSON.stringify(frames[0]), JSON.stringify({ season_id: 's1', name: '第一幕', x: 44, y: 44, w: 228, h: 302 }));
  assert.equal(frames[1].x, 474);
  assert.equal(frames[1].y, 44);
  // 连线对：仅季内相邻（按 index 排序）；运行态端点 → run
  const edges = comp.computed.seasonEdges.call(vm3);
  assert.equal(edges.length, 2);
  assert.equal(edges[0].a.index, 0);
  assert.equal(edges[0].b.index, 1);
  assert.equal(edges[0].run, true);
  assert.equal(edges[1].a.index, 2);
  assert.equal(edges[1].b.index, 3);
  assert.equal(edges[1].run, false);
  assert.equal(comp.methods.edgePath.call(vm3, edges[0]), 'M158,120 C158,160 158,212 158,252');
  // emits：tidy / season-rename / idea-edit / open（select 保留）
  comp.methods.tidy.call(vm3);
  assert.equal(JSON.stringify(emitted.at(-1)), JSON.stringify(['tidy']));
  comp.methods.seasonDbl.call(vm3, frames[0]);
  assert.equal(JSON.stringify(emitted.at(-1)), JSON.stringify(['season-rename', { season_id: 's1', name: '第一幕' }]));
  const idea = { id: 3, x: 0, y: 0, text: '灵光' };
  comp.methods.ideaDbl.call(vm3, idea);
  assert.equal(JSON.stringify(emitted.at(-1)), JSON.stringify(['idea-edit', { idea }]));
  comp.methods.pick.call(vm3, chapters[0]);
  assert.equal(JSON.stringify(emitted.at(-1)), JSON.stringify(['open', { chapter: chapters[0] }]));
  assert.equal(JSON.stringify(emitted.at(-2)), JSON.stringify(['select', chapters[0]]));
  // 小地图点击跳转：世界坐标 = 包围盒原点 + (click-rect)/scale；视口居中
  vm3.mmBox = comp.computed.mmBox.call(vm3);
  vm3.tx = 12; vm3.ty = 34; vm3.z = 1.5;
  comp.methods.mmJump.call(vm3, { clientX: 75, clientY: 50 });
  // sx = 150/650, sy = 100/292 → wx = 70 + 325 = 395, wy = 80 + 146 = 226
  assert.ok(Math.abs(vm3.tx - (200 - 395 * 1.5)) < 1e-6, `tx ${vm3.tx}`);
  assert.ok(Math.abs(vm3.ty - (150 - 226 * 1.5)) < 1e-6, `ty ${vm3.ty}`);
  // 小地图点色：done=绿 / run=强调 / 其他=默认
  assert.equal(comp.methods.mmDotCls.call(vm3, chapters[0]), 'mm-dot cv-dot-done');
  assert.equal(comp.methods.mmDotCls.call(vm3, chapters[1]), 'mm-dot cv-dot-run');
  assert.equal(comp.methods.mmDotCls.call(vm3, chapters[2]), 'mm-dot');
  // 运行态判定（view 字段 status）
  assert.equal(comp.methods.isRunning.call(vm3, chapters[1]), true);
  assert.equal(comp.methods.isRunning.call(vm3, chapters[0]), false);
  // 模板接线 + canvas.css 存在且 .cv- 前缀
  assert.match(comp.template, /cv-season/);
  assert.match(comp.template, /cv-edges/);
  assert.match(comp.template, /cv-gen/);
  assert.match(comp.template, /@dblclick\.stop="seasonDbl/);
  assert.match(comp.template, /@dblclick\.stop="ideaDbl/);
  assert.match(comp.template, /@click="mmJump/);
  assert.match(comp.template, /I18N\.t\('canvas\.tidy'\)/);
  const css = read('static/spa/css/canvas.css');
  assert.match(css, /\.cv-season\b/);
  assert.match(css, /\.cv-edge-run\b/);
  assert.match(css, /\.cv-gen\b/);
});
