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