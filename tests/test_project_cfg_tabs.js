// Run with: node --test tests/test_project_cfg_tabs.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');

function load(kind) {
  const ctx = { console, I18N: { t: k => k, isEn: () => false } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'static/vendor/vue.global.prod.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(root, `static/spa/js/views/cfg-dialog-${kind}.js`), 'utf8'), ctx);
  return { component: ctx.Views[`${kind}CfgDialog`], ctx };
}

for (const kind of ['comic', 'drama']) {
  test(`${kind} settings group fields and reset the tab without changing data`, () => {
    const { component, ctx } = load(kind);
    assert.doesNotThrow(() => ctx.Vue.compile(component.template));
    const panes = Object.fromEntries([...component.template.matchAll(/<el-tab-pane name="(\w+)"[\s\S]*?>([\s\S]*?)<\/el-tab-pane>/g)].map(m => [m[1], m[2]]));
    assert.deepEqual(Object.keys(panes), kind === 'comic' ? ['general', 'image'] : ['general', 'image', 'video']);
    for (const field of ['llm', 'dt', 'dt_side', 'score', 'redo', 'stop_low', 'score_min']) assert.match(panes.general, new RegExp(`cfg\\.${field}\\b`));
    for (const field of ['loras_i', 'dt_steps_i']) assert.match(panes.image, new RegExp(`cfg\\.${field}\\b`));
    if (kind === 'drama') for (const field of ['dt_model_v', 'dt_ref_v', 'loras_v', 'dt_steps_v', 'dt_seconds']) assert.match(panes.video, new RegExp(`cfg\\.${field}\\b`));
    const state = { ...component.data(), cfg: { llm: 'original', loras_i: [{ file: 'x' }] } };
    state.activeTab = kind === 'drama' ? 'video' : 'image';
    component.watch.modelValue.call(state, false);
    assert.notEqual(state.activeTab, 'general');
    component.watch.modelValue.call(state, true);
    assert.equal(state.activeTab, 'general');
    assert.deepEqual(state.cfg, { llm: 'original', loras_i: [{ file: 'x' }] });
  });
}

test('dialog labels use shared translation keys and drama scoring uses its own key', () => {
  for (const kind of ['comic', 'drama']) {
    const { component } = load(kind);
    assert.match(component.template, /I18N\.t\('cfg\.tabGeneral'\)/);
    assert.match(component.template, /I18N\.t\('cfg\.tabImage'\)/);
    assert.match(component.template, /:disabled="!cfg\.dt"/);
    assert.match(component.watch['cfg.dt'].toString(), /activeTab = 'general'/);
    if (kind === 'drama') {
      assert.match(component.template, /I18N\.t\('cfg\.tabVideo'\)/);
      assert.match(component.template, /I18N\.t\('d\.scoreAutoHint'\)/);
    }
  }
});
