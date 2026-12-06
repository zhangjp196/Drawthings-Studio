// Run with: node --test tests/test_config_tabs.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function runtime() {
  const root = path.resolve(__dirname, '..');
  const c = { console }; c.window = c; vm.createContext(c);
  vm.runInContext(fs.readFileSync(path.join(root, 'static/vendor/vue.global.prod.js'), 'utf8'), c);
  Object.assign(c, { ref: c.Vue.ref, computed: c.Vue.computed, reactive: c.Vue.reactive, watch: c.Vue.watch,
    onMounted: () => {}, onBeforeUnmount: () => {}, router: { currentRoute: c.Vue.ref({ query: {} }) },
    Theme: { current: () => 'light', onChange: () => () => {} },
    I18N: { t: k => k, current: () => 'en', onChange: () => () => {} } });
  vm.runInContext(fs.readFileSync(path.join(root, 'static/spa/js/views/configs.js'), 'utf8'), c);
  return c;
}

test('tabs reset on every open and validation selects the invalid generation tab', async () => {
  const c = runtime(), saved = [], errors = [];
  c.API = { get: async () => ({}), put: async (url, body) => saved.push(body), post: async (url, body) => saved.push(body) };
  c.ElementPlus = { ElMessage: { success: () => {}, error: e => errors.push(e) } };
  const page = c.Views.configs.setup();
  page.openEdit('drawthings', { id: 'd', name: 'DT', base_url: 'host', model_image: 'old',
    generation_image: { loras: [{ file: 'old-lora', weight: 0.5 }], unknown: 7 }, generation_video: { seed: 42 } });
  page.configTab.value = 'image';
  page.generation.video.strength = '2';
  await page.save();
  assert.equal(saved.length, 0);
  assert.equal(page.configTab.value, 'video');
  assert.equal(page.generationAdvanced.video[0], 'advanced');
  assert.equal(page.generationAdvanced.image.length, 0);
  assert.equal(errors.length, 1);
  page.generation.video.strength = '0.5';
  await page.save();
  assert.equal(saved[0].model_image, 'old');
  assert.equal(saved[0].generation_image.unknown, 7);
  assert.equal(saved[0].generation_image.loras[0].file, 'old-lora');
  assert.equal(saved[0].generation_video.seed, 42);
  assert.equal(saved[0].generation_video.strength, 0.5);
  page.openNew('llm');
  assert.equal(page.configTab.value, 'general');
  assert.equal(page.generationAdvanced.video.length, 0);
  assert.equal(page.f.model_image, '');
  page.configTab.value = 'advanced';
  page.openEdit('llm', { id: 'l', name: 'LLM', base_url: 'url', model: 'm' });
  assert.equal(page.configTab.value, 'general');
  page.configTab.value = 'advanced';
  page.openEdit('drawthings', { id: 'd', name: 'DT', base_url: 'host' });
  assert.equal(page.configTab.value, 'general');
  assert.equal(page.f.model, '');
});

test('LLM temperature and context length are edited, validated and sent', async () => {
  const c = runtime(), saved = [], errors = [];
  c.API = { get: async () => ({ llm_items: [], dt_items: [], llm_count: 0, drawthing_count: 0, llm_max: 3, dt_max: 1 }), put: async (url, body) => saved.push(body), post: async (url, body) => saved.push(body) };
  c.ElementPlus = { ElMessage: { success: () => {}, error: e => errors.push(e) } };
  const page = c.Views.configs.setup();
  page.openEdit('llm', { id: 'l', name: 'LLM', base_url: 'url', model: 'm', temperature: 0.25, context_length: 8192 });
  assert.equal(page.f.temperature, 0.25);
  assert.equal(page.f.context_length, 8192);
  await page.save();
  assert.equal(saved[0].temperature, 0.25);
  assert.equal(saved[0].context_length, 8192);
  page.configTab.value = 'general';
  page.f.temperature = '2.5';
  await page.save();
  assert.equal(errors.length, 1);
  assert.equal(page.configTab.value, 'advanced');
  page.f.temperature = '';
  page.f.context_length = '100';
  await page.save();
  assert.equal(errors.length, 2);
  page.f.context_length = '';
  await page.save();
  assert.equal(saved[1].temperature, null);
  assert.equal(saved[1].context_length, 0);
});
