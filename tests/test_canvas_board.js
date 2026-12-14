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
  assert.match(html, /views\/canvas-board\.js/);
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
