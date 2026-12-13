// Run with: node --test tests/test_config_connection.js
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
    Theme: { current: () => 'light', onChange: () => () => {} },
    I18N: { t: (k, ...a) => k + (a.length ? ':' + a.join(',') : ''), current: () => 'en', onChange: () => () => {} } });
  vm.runInContext(fs.readFileSync(path.join(root, 'static/spa/js/views/configs.js'), 'utf8'), c);
  return c;
}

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
