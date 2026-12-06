// Run with: node --test tests/test_config_flow.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
function runtime() {
  const c = { console }; c.window = c; vm.createContext(c);
  vm.runInContext(fs.readFileSync(path.join(root, 'static/vendor/vue.global.prod.js'), 'utf8'), c);
  Object.assign(c, { ref: c.Vue.ref, computed: c.Vue.computed, reactive: c.Vue.reactive, watch: c.Vue.watch,
    onMounted: () => {}, onBeforeUnmount: () => {}, router: { currentRoute: c.Vue.ref({ query: {} }) },
    Theme: { current: () => 'light', onChange: () => () => {} }, VueFlowCore: { VueFlow: {} },
    I18N: { t: (k, ...a) => k + (a.length ? ':' + a.join(',') : ''), current: () => 'en', onChange: () => () => {} } });
  for (const file of ['config-flow', 'configs']) vm.runInContext(fs.readFileSync(path.join(root, `static/spa/js/views/${file}.js`), 'utf8'), c);
  return c;
}
test('connection graph shows status without exposing legacy model or LoRA fields', () => {
  const c = runtime(), props = c.Vue.reactive({ llms: [{ id: 'l1', name: 'LLM', model: 'm', api_key: 'test-key-value', base_url: 'https://secret-url' }], dts: [{ id: 'd1', name: 'DT', model_image: 'legacy-model', generation_image: { loras: [{ file: 'legacy-lora', weight: 1 }] } }], statuses: {} });
  const events = [], view = c.Views.configFlow.setup(props, { emit: (...args) => events.push(args) });
  let graph = view.graph.value;
  assert.equal(graph.nodes.length, 3);
  assert.equal(graph.edges.length, 1);
  assert.match(graph.nodes.find(n => n.id === 'dt-0').data.label, /cfg.dtStatusUnknown/);
  for (const value of ['secret-key', 'secret-url', 'legacy-model', 'legacy-lora']) assert.equal(JSON.stringify(graph).includes(value), false);
  view.onNodeClick({ node: { id: 'dt-0' } });
  assert.equal(events[0][0], 'edit'); assert.equal(events[0][1].type, 'drawthings'); assert.equal(events[0][1].id, 'd1');
  props.statuses.d1 = { online: true, models: 4 }; graph = view.graph.value;
  assert.match(graph.nodes.find(n => n.id === 'dt-0').data.label, /cfg.dtStatusOnline:4/);
  props.statuses.d1.online = false;
  assert.match(view.graph.value.nodes.find(n => n.id === 'dt-0').data.label, /cfg.dtStatusOffline/);
});
test('connection graph handles an empty configuration', () => {
  const c = runtime();
  assert.equal(c.ConfigFlow.build([], [], {}, 0, c.I18N.t).nodes.length, 0);
});
test('editing a connection preserves legacy model and LoRA settings', async () => {
  const c = runtime(), saved = [];
  c.API = { get: async () => ({ llm_items: [], dt_items: [] }), put: async (url, body) => saved.push({ url, body }) };
  c.ElementPlus = { ElMessage: { warning: () => {}, success: () => {}, error: e => { throw Error(e); } } };
  const page = c.Views.configs.setup();
  page.openEdit('drawthings', { id: 'd', name: 'Draw', base_url: 'host', model_image: 'legacy-model', generation_image: { loras: [{ file: 'legacy-lora', weight: 0.5 }] } });
  await page.save();
  assert.equal(saved[0].body.model_image, 'legacy-model');
  assert.equal(saved[0].body.generation_image.loras[0].file, 'legacy-lora');
  assert.equal(saved[0].body.generation_image.loras[0].weight, 0.5);
});
