// Run with: node --test tests/test_project_drama_bindings.js
// 回归守卫：project-drama 的总体「全局角色」页签在模板里引用 globalChars 等绑定，
// setup() 的 return 漏掉它们会导致渲染报错（Cannot read properties of undefined (reading 'length')），
// 页面仍显示但该页签交互失效。两套视图（漫画/短剧）必须对称暴露这些绑定。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

function returnKeys(src) {
  const i = src.lastIndexOf('\n    return {');
  assert.ok(i >= 0, 'setup return block not found');
  const tail = src.slice(i);
  const end = tail.indexOf('\n    };');
  assert.ok(end > 0, 'setup return end not found');
  const body = tail.slice(0, end);
  const keys = new Set();
  for (const m of body.matchAll(/(?:^|[\s,{])([A-Za-z_$][\w$]*)\s*(?=,|\n|$|:)/g)) keys.add(m[1]);
  return keys;
}

for (const kind of ['comic', 'drama']) {
  test(`project-${kind}: 全局角色绑定全部从 setup 返回`, () => {
    const file = `static/spa/js/views/project-${kind}.js`;
    const src = read(file);
    const keys = returnKeys(src);
    const tplStart = src.indexOf('template: `');
    const tplEnd = src.indexOf('`,\n  setup(', tplStart);
    const tpl = src.slice(tplStart, tplEnd);
    const required = ['globalChars', 'globalMoveSeason', 'addGlobalChar', 'delGlobalChar', 'saveGlobalChars',
      'moveGlobalToSeason', 'moveSeasonToGlobal', 'genGlobalCharDesc'];
    for (const k of required) {
      assert.ok(tpl.includes(k), `${file} 模板应使用 ${k}`);
      assert.ok(keys.has(k), `${file} setup 返回必须包含 ${k}（否则渲染时报 undefined.length）`);
    }
  });
}
