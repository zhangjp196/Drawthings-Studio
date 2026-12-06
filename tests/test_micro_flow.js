// Run with: node --test tests/test_micro_flow.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
function runtime() {
  const c = { console }; c.window = c;
  vm.createContext(c);
  vm.runInContext(fs.readFileSync(path.join(root, 'static/vendor/vue.global.prod.js'), 'utf8'), c);
  Object.assign(c, { ref: c.Vue.ref, computed: c.Vue.computed, VueFlowCore: { VueFlow: {} },
    I18N: { t: key => key }, Tasks: { store: c.Vue.reactive({ jobs: {} }) } });
  vm.runInContext(fs.readFileSync(path.join(root, 'static/spa/js/views/micro-flow.js'), 'utf8'), c);
  return c;
}
test('shows only selected models, supported capabilities and this work’s running tasks', async () => {
  const c = runtime(), emitted = [];
  const data = { work: { llm_config_id: 'l1', llm_name: 'LLM', vision: true, drawthings_config_id: 'd1', dt_name: 'DT', dt_model_image: '__none__', dt_model_video: '' },
    llm_configs: [{ id: 'l1', model: 'selected', base_url: 'secret-url' }, { id: 'l2', model: 'other' }],
    drawthing_configs: [{ id: 'd1', model_image: 'image', model_video: 'video', api_key: 'secret-key' }], sessions: [{ id: 's1' }] };
  c.Tasks.store.jobs = { a: { scope: 'micro', target_id: 'w1', status: 'running' }, b: { scope: 'micro', target_id: 'w2', status: 'running' }, c: { scope: 'micro', target_id: 'w1', status: 'done' } };
  const view = c.Views.microFlow.setup({ data, workId: 'w1' }, { emit: (...a) => emitted.push(a) });
  const labels = view.items.value.map(x => x.label).join('|');
  assert.match(labels, /selected/); assert.match(labels, /mw.flowVision/); assert.match(labels, /mw.flowVideo/);
  assert.doesNotMatch(labels, /mw.flowImage|secret|other/);
  assert.match(view.items.value[2].label, /1$/); assert.match(view.items.value[3].label, /1$/);
  view.onNodeClick({ node: { id: 'dt' } }); view.open('sessions'); view.open('tasks');
  assert.deepEqual(emitted, [['configure'], ['sessions'], ['tasks']]);
  c.Tasks.store.jobs.a.status = 'done'; await c.Vue.nextTick();
  assert.match(view.items.value[3].label, /0$/);
});
test('empty work remains usable and explicit model override wins', () => {
  const c = runtime(), t = c.I18N.t;
  const empty = c.Views.microFlowItems({}, 'w', [], t);
  assert.equal(empty.length, 4); assert.match(empty[1].label, /mw.dtNone/);
  assert.match(empty[2].label, /0$/); assert.match(empty[3].label, /0$/);
  const selected = c.Views.microFlowItems({ work: { drawthings_config_id: 'd', dt_model_image: 'custom' }, drawthing_configs: [{ id: 'd', model_image: '', model_video: '__none__' }] }, 'w', [], t);
  assert.match(selected[1].label, /mw.flowImage/); assert.doesNotMatch(selected[1].label, /mw.flowVideo/);
});
