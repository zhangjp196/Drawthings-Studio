// studio 壳接线测试：路由 '/' 进 studio；index.html 加载 v10 壳组件；studio.js 绑定齐。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('router: / 进 studio，/home 保留旧首页', () => {
  const src = read('static/spa/js/router.js');
  assert.ok(src.includes("{ path: '/', component: Views.studio }"));
  assert.ok(src.includes("{ path: '/home', component: Views.home }"));
});

test('index.html 加载壳组件与样式', () => {
  const src = read('static/spa/index.html');
  for (const f of ['studio-rail.js', 'studio-strip.js', 'studio-palette.js', 'studio-zen.js', 'studio-sheet.js', 'studio.js']) {
    assert.ok(src.includes(`views/${f}`), `缺少 ${f}`);
  }
  for (const f of ['canvas.css', 'shell.css', 'sheet.css']) {
    assert.ok(src.includes(`css/${f}`), `缺少 ${f}`);
  }
});

test('studio.js 绑定 rail/strip/canvas/sheet/zen/palette', () => {
  const src = read('static/spa/js/views/studio.js');
  assert.ok(src.includes('ref="railRef"') && src.includes('addChars(delta)'));
  for (const bind of [
    '<studio-rail', '@open="openProject"', '@tidy="tidy"', '@season-rename="renameSeason"',
    '@idea-edit="openIdea(', '@open="openChapter(', '<studio-strip', '@add-chapter="addChapter"',
    '<studio-sheet', '@mutated="load"', '<studio-zen', '@save="saveZen"',
    '<studio-palette', '@jump="paletteJump"', "key.toLowerCase() === 'k'",
  ]) {
    assert.ok(src.includes(bind), `缺少 ${bind}`);
  }
});

test('studio.js 三线 url 与章节对账保存', () => {
  const src = read('static/spa/js/views/studio.js');
  assert.ok(src.includes("/api/novels") && src.includes("/api/comics") && src.includes("/api/dramas"));
  assert.ok(src.includes('const list = ord.map'));
  assert.ok(src.includes('seasons/${sid}'));
});