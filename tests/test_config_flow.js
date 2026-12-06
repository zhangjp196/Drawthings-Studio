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
test('only configured relationships appear, status changes and secrets stay out', () => {
  const c = runtime(), props = c.Vue.reactive({ llms: [{ id: 'l1', name: 'LLM', model: 'm', api_key: 'secret-key', base_url: 'https://secret-url' }], dts: [{ id: 'd1', name: 'DT', model_image: 'image-model', generation_image: { loras: [{ file: 'a', weight: 0 }] }, generation_video: { loras: [{ file: 'b', weight: 0.7 }] } }], statuses: {} });
  const events = [], view = c.Views.configFlow.setup(props, { emit: (...args) => events.push(args) });
  let g = view.graph.value;
  assert.equal(g.nodes.length, 7);
  assert.equal(g.edges.length, 5);
  assert.equal(g.edges.some(e => e.source.startsWith('llm') && e.target.startsWith('dt')), false);
  assert.equal(g.edges.find(e => e.target === 'dt-0-image-lora-0').source, 'dt-0-image');
  assert.equal(g.edges.find(e => e.target === 'dt-0-video-lora-0').source, 'dt-0-video');
  assert.match(g.nodes.find(n => n.id === 'dt-0').data.label, /cfg.dtStatusUnknown/);
  assert.match(g.nodes.find(n => n.id === 'dt-0-video').data.label, /cfg.flowNoModel/);
  assert.match(g.nodes.find(n => n.id === 'dt-0-image-lora-0').data.label, /× 0$/);
  assert.equal(JSON.stringify(g).includes(props.llms[0].api_key), false);
  assert.equal(JSON.stringify(g).includes(props.llms[0].base_url), false);
  view.onNodeClick({ node: { id: 'dt-0-video-lora-0' } });
  assert.equal(events[0][0], 'edit'); assert.equal(events[0][1].type, 'drawthings'); assert.equal(events[0][1].id, 'd1');
  props.statuses.d1 = { online: true, models: 4 }; g = view.graph.value;
  assert.match(g.nodes.find(n => n.id === 'dt-0').data.label, /cfg.dtStatusOnline:4/);
  props.statuses.d1.online = false;
  assert.match(view.graph.value.nodes.find(n => n.id === 'dt-0').data.label, /cfg.dtStatusOffline/);
});
test('large LoRA lists are bounded and retain correct edit targets', () => {
  const c = runtime(), loras = Array.from({ length: 31 }, (_, i) => ({ file: 'lora-' + i, weight: 1 }));
  const events = [], props = { llms: [], dts: [{ id: 'd', generation_image: { loras } }], statuses: {} };
  const view = c.Views.configFlow.setup(props, { emit: (...args) => events.push(args) });
  assert.equal(view.graph.value.pages, 3); assert.equal(view.graph.value.nodes.length, 15);
  view.page.value = 2;
  assert.equal(view.graph.value.nodes.length, 10);
  view.open('dt-0-image-lora-30'); assert.equal(events[0][1].id, 'd');
  props.dts[0].generation_image.loras = [];
  assert.equal(c.ConfigFlow.build([], props.dts, {}, 2, c.I18N.t).page, 0);
  assert.equal(c.ConfigFlow.build([], [], {}, 0, c.I18N.t).nodes.length, 0);
});
test('Draw Things default models load by kind, preserve manual input and save', async () => {
  const c = runtime(), pending = [], saved = [];
  c.API = { get: url => url.startsWith('/api/dt-models?') ? new Promise(resolve => pending.push(resolve)) : Promise.resolve({ loras: [] }),
    put: async (url, body) => { saved.push({ url, body }); }, post: async () => {}, };
  c.ElementPlus = { ElMessage: { warning: () => {}, success: () => {}, error: () => {} } };
  const page = c.Views.configs.setup();
  page.openEdit('drawthings', { id: 'd', name: 'Draw', base_url: 'host-a', model_image: 'saved-image', model_video: 'saved-video' });
  assert.equal(page.f.model_image, 'saved-image'); assert.equal(pending.length, 1);
  page.f.base_url = 'host-b';
  const request = page.fetchDtModels();
  pending[1]({ models: [{ file: 'image', name: 'Image', video: false }, { file: 'video', video: true }] });
  await request;
  pending[0]({ models: [{ file: 'stale', video: false }] });
  await Promise.resolve();
  assert.equal(page.dtModelChoices('image')[0].file, 'image');
  assert.equal(page.dtModelChoices('video')[0].file, 'video');
  page.f.model_image = 'manual-image'; page.f.model_video = 'manual-video';
  await page.save();
  assert.equal(saved[0].url, '/api/configs/drawthings/d');
  assert.equal(saved[0].body.model_image, 'manual-image'); assert.equal(saved[0].body.model_video, 'manual-video');
});

test('flow nodes open the existing configuration editor with the correct data', () => {
  const c = runtime(), page = c.Views.configs.setup();
  page.llmItems.value = [{ id: 'l', name: 'Language', model: 'model', supports_vision: 'yes' }];
  page.dtItems.value = [{ id: 'd', name: 'Draw', base_url: '', generation_video: { loras: [{ file: 'video-lora', weight: 0.5 }] } }];
  const flow = c.Views.configFlow.setup({ llms: page.llmItems.value, dts: page.dtItems.value, statuses: {} }, { emit: (event, target) => page.openFlowEdit(target) });
  flow.open('dt-0-video-lora-0');
  assert.equal(page.dlg.value, true); assert.equal(page.editId.value, 'd'); assert.equal(page.f.config_type, 'drawthings');
  assert.equal(page.generation.video.loras[0].file, 'video-lora');
  flow.open('llm-0-model');
  assert.equal(page.editId.value, 'l'); assert.equal(page.f.model, 'model');
  page.openFlowEdit({ type: 'llm', id: 'deleted' }); assert.equal(page.editId.value, 'l');
});
