// Run with: node --test tests/test_work_loras.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
function runtime() {
  const c = { console }; c.window = c; vm.createContext(c);
  vm.runInContext(fs.readFileSync(path.join(root, 'static/vendor/vue.global.prod.js'), 'utf8'), c);
  Object.assign(c, { ref: c.Vue.ref, watch: c.Vue.watch, I18N: { t: k => k }, ElementPlus: { ElMessage: { info: () => {}, warning: () => {} } } });
  vm.runInContext(fs.readFileSync(path.join(root, 'static/spa/js/views/work-loras.js'), 'utf8'), c);
  return c;
}
test('work LoRA editor distinguishes legacy inheritance and an empty override', () => {
  const c = runtime(), props = c.Vue.reactive({ modelValue: null, configId: 'd1' });
  const editor = c.Views.workLoras.setup(props, { emit: (name, value) => { assert.equal(name, 'update:modelValue'); props.modelValue = value; } });
  editor.inherit(false); assert.equal(props.modelValue.length, 0);
  editor.add(); editor.update(0, 'file', 'portrait.safetensors'); editor.update(0, 'weight', 0.7);
  assert.equal(props.modelValue[0].file, 'portrait.safetensors'); assert.equal(props.modelValue[0].weight, 0.7);
  editor.remove(0); assert.equal(props.modelValue.length, 0);
  editor.inherit(true); assert.equal(props.modelValue, null);
});
test('LoRA choices use the selected connection and ignore stale responses', async () => {
  const c = runtime(), requests = [];
  c.API = { get: url => new Promise(resolve => requests.push({url, resolve})) };
  const props = c.Vue.reactive({ modelValue: [], configId: 'first' });
  const editor = c.Views.workLoras.setup(props, { emit: () => {} });
  const first = editor.fetchChoices();
  props.configId = 'second'; await c.Vue.nextTick();
  const second = editor.fetchChoices();
  requests[1].resolve({ loras: [{ file: 'new', name: 'New' }] }); await second;
  requests[0].resolve({ loras: [{ file: 'old' }] }); await first;
  assert.match(requests[1].url, /config_id=second/);
  assert.equal(editor.choices.value[0].file, 'new');
});
