// Run with: node --test tests/test_micro_cfg_tabs.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');

function compile(file) {
  // Vue compile 的 decodeEntities 用 <div foo="..."> 解码属性实体，桩需支持该路径
  const el = {
    textContent: '',
    children: [],
    set innerHTML(value) {
      this.textContent = value;
      const m = value.match(/^<div foo="([\s\S]*)">$/);
      this.children = m ? [{ getAttribute: () => m[1].replace(/&quot;/g, '"') }] : [];
    },
  };
  const ctx = { console, I18N: { t: k => k, isEn: () => false }, Views: {} };
  ctx.window = ctx;
  ctx.document = { createElement: () => el };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'static/vendor/vue.global.prod.js'), 'utf8'), ctx);
  Object.assign(ctx, {
    ref: ctx.Vue.ref, computed: ctx.Vue.computed, reactive: ctx.Vue.reactive, watch: ctx.Vue.watch,
    onMounted: () => {}, onBeforeUnmount: () => {}, nextTick: ctx.Vue.nextTick,
  });
  const source = fs.readFileSync(path.join(root, 'static/spa/js/views/' + file), 'utf8');
  vm.runInContext(source, ctx);
  return { ctx, source };
}

for (const [file, name] of [['micro.js', 'micro'], ['micro-work.js', 'microWork']]) {
  test(`${name} groups the configuration dialog into general, image and video tabs`, () => {
    const { ctx, source } = compile(file);
    assert.match(source, /class="ds-tabbed-dialog"/);
    const dialog = source.match(/<el-dialog class="ds-tabbed-dialog"[\s\S]*?<\/el-dialog>/)[0];
    const tabs = [...dialog.matchAll(/<el-tab-pane[^>]*name="(\w+)"/g)].map(m => m[1]);
    assert.deepEqual(tabs, ['general', 'image', 'video']);
    const panes = Object.fromEntries([...dialog.matchAll(/<el-tab-pane[^>]*name="(\w+)"[^>]*>([\s\S]*?)<\/el-tab-pane>/g)].map(m => [m[1], m[2]]));
    const p = name === 'micro' ? 'f' : 'cfg';
    assert.match(panes.general, new RegExp(`${p}\\.title`));
    assert.match(panes.general, new RegExp(`${p}\\.side`));
    assert.match(panes.image, new RegExp(`${p}\\.loras_i`));
    assert.match(panes.image, new RegExp(`${p}\\.steps_i`));
    assert.match(panes.video, new RegExp(`${p}\\.loras_v`));
    assert.match(panes.video, new RegExp(`${p}\\.steps_v`));
    assert.match(panes.video, new RegExp(`${p}\\.seconds`));
    for (const key of ['mc.tabGeneral', 'mc.tabImage', 'mc.tabVideo']) assert.match(dialog, new RegExp(`I18N\\.t\\('${key.replace('.', '\\.')}'\\)`));
    assert.doesNotThrow(() => ctx.Vue.compile(dialog));
  });
}

test('new work returns to the general tab on open and on validation errors', () => {
  const { source } = compile('micro.js');
  assert.match(source, /const newTab = ref\('general'\)/);
  assert.match(source, /:disabled="!f\.dt"/);
  assert.match(source.slice(source.indexOf('watch(() => f.dt')), /newTab\.value = 'general'/);
  const open = source.split('\n').find(line => line.includes('async function openNew'));
  assert.match(source.slice(source.indexOf(open), source.indexOf(open) + 200), /newTab\.value = 'general'/);
  for (const key of ['mc.titleRequired', 'mc.llmRequired']) {
    const line = source.split('\n').find(item => item.includes(key) && item.includes('warning'));
    assert.match(line, /newTab\.value = 'general'/);
  }
});

test('work settings reset the tab without touching form values', () => {
  const { source } = compile('micro-work.js');
  assert.match(source, /function openCfg\(\) \{[^}]*cfgTab\.value = 'general'/);
  assert.match(source, /cfgTab\.value = 'general';\s*cfgDlg\.value = true/);
  assert.match(source, /:disabled="!cfg\.dt"/);
  assert.match(source.slice(source.indexOf('watch(() => cfg.dt')), /cfgTab\.value = 'general'/);
});

test('novel kind selector drives creation dialog and work settings', () => {
  for (const [file, name] of [['micro.js', 'micro'], ['micro-work.js', 'microWork']]) {
    const { ctx, source } = compile(file);
    const p = name === 'micro' ? 'f' : 'cfg';
    const cn = name === 'micro' ? 'isNovel' : 'cfgNovel';
    // 创作类型选择（视觉 / 小说）+ 小说提示
    assert.match(source, new RegExp(`${p}\\.wkind`));
    for (const key of ['mc.kind', 'mc.kindVisual', 'mc.kindNovel', 'mc.kindNovelHint']) {
      assert.match(source, new RegExp(`I18N\\.t\\('${key.replace('.', '\\.')}'\\)`));
    }
    // 小说隐藏 DrawThings / 评分依据 / 图像与视频 tab
    assert.match(source, new RegExp(`v-if="!${cn}" :label="I18N\\.t\\('mc\\.dt'\\)"`));
    assert.match(source, new RegExp(`el-tab-pane v-if="!${cn}"[^>]*name="image"`));
    assert.match(source, new RegExp(`el-tab-pane v-if="!${cn}"[^>]*name="video"`));
    // 类型切到小说时回通用 tab
    assert.match(source.slice(source.indexOf(`watch(${cn},`)), /\.value = 'general'/);
    // 创建 / 保存携带 work_kind
    assert.match(source, new RegExp(`work_kind: ${p}\\.wkind`));
    assert.doesNotThrow(() => ctx.Vue.compile(source.match(/template: `([\s\S]*?)`,\n  (props|emits|components|setup)/)[1]));
  }
});

test('micro-work settings hide scoring and pass novel flag to chat', () => {
  const { source } = compile('micro-work.js');
  assert.match(source, /v-if="!cfgNovel" :label="I18N\.t\('mc\.scoreMode'\)"/);
  assert.match(source, /v-if="cfg\.dt && !cfgNovel"/);
  assert.match(source, /:novel="isNovel"/);
  assert.match(source, /I18N\.t\('mw\.tagNovel'\)/);
  assert.match(source, /API\.download\(`\/api\/micro\/\$\{props\.id\}\/text\/export`\)/);
  const chat = compile('micro-chat.js');
  assert.match(chat.source, /novel: \{ type: Boolean, default: false \}/);
  assert.match(chat.source, /props\.novel \? I18N\.t\('mw\.phNovel'\)/);
});
