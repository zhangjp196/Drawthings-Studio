// 全局顶部 tab 导航：漫画/视频/小说走新版 studio，微创作/设置并入同一 tab 栏，杜绝新旧双壳叠加
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('top-tabs 组件存在且五分区接线正确', () => {
  const src = read('static/spa/js/views/top-tabs.js');
  assert.ok(src.includes('Views.topTabs'), '缺 Views.topTabs');
  for (const label of ['漫画创作', '视频创作', '小说创作', '微创作', '设置']) {
    assert.ok(src.includes(label), `缺 tab：${label}`);
  }
  assert.ok(src.includes("router.push('/micro')"), '微创作 tab 应进入 /micro');
  assert.ok(src.includes("st-open-settings"), '设置 tab 应以覆盖层打开配置管理（不换页面）');
  assert.ok(src.includes('StUI.state.navLine'), '创作类 tab 应通过 navLine 通知 studio 切线');
});

test('app.js 外壳：顶部 tab 在五个主分区显示，设置页隐藏旧侧栏', () => {
  const app = read('static/spa/js/app.js');
  assert.ok(!app.includes('<top-tabs'), '外壳不再单独渲染顶栏（已并入各视图顶条）');
  for (const f of ['studio-strip.js', 'studio-micro.js', 'configs.js']) {
    assert.ok(read('static/spa/js/views/' + f).includes('<top-tabs />'), f + ' 应内嵌顶部 tab 栏');
  }
  assert.ok(app.includes("path().startsWith('/configs')"), '设置页应进入 studio-mode 隐藏旧侧栏');
  assert.ok(app.includes("app.component('top-tabs', Views.topTabs)"), 'top-tabs 应注册为全局组件');
});

test('studio 左栏不再重复微创作/设置入口', () => {
  const rail = read('static/spa/js/views/studio-rail.js');
  assert.ok(!rail.includes("$emit('micro')") && !rail.includes("$emit('set')"), '左栏不应再有微创作/设置 frow');
  const studio = read('static/spa/js/views/studio.js');
  assert.ok(studio.includes('StUI.state.navLine'), 'studio 应响应顶部 tab 切线');
  assert.ok(studio.includes('StUI.state.curLine'), 'studio 应回写当前线供 tab 高亮');
});

test('index.html 加载顺序：top-tabs 在 app.js 之前', () => {
  const html = read('static/spa/index.html');
  const iT = html.indexOf('top-tabs.js');
  const iA = html.indexOf('js/app.js');
  assert.ok(iT > -1 && iT < iA, 'top-tabs.js 应在 app.js 之前加载');
});

test('top-tabs 提供全局三态主题切换并实时同步 Theme', () => {
  const src = read('static/spa/js/views/top-tabs.js');
  assert.ok(src.includes('Theme.current'), '应读取全局主题');
  assert.ok(src.includes('Theme.set'), '应写入全局主题');
  assert.ok(src.includes('Theme.onChange'), '应监听全局主题变化');
  for (const id of ["'light'", "'system'", "'dark'"]) {
    assert.ok(src.includes(`id: ${id}`), `缺主题选项 ${id}`);
  }
  const studio = read('static/spa/js/views/studio.js');
  assert.ok(!studio.includes('@theme='), 'studio 不应再绑定局部主题事件');

  const store = new Map();
  const ctx = {
    console,
    Date,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    },
    document: {
      documentElement: {
        setAttribute() {},
        classList: { toggle() {}, contains() { return false; } },
      },
      title: '',
      createElement: () => ({ setAttribute() {}, style: {}, children: [] }),
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    VueRouter: { useRoute: () => ({ path: '/' }) },
    router: { push() {} },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('static/vendor/vue.global.prod.js'), ctx);
  vm.runInContext(read('static/spa/js/i18n.js'), ctx);
  vm.runInContext(read('static/spa/js/studio-ui.js'), ctx);
  vm.runInContext(read('static/spa/js/theme.js'), ctx);
  vm.runInContext(read('static/spa/js/views/top-tabs.js'), ctx);

  const api = ctx.Views.topTabs.setup();
  assert.equal(api.theme.value, 'system');
  assert.deepEqual(api.themes.value.map((x) => x.id), ['light', 'system', 'dark']);
  api.setTheme('dark');
  assert.equal(ctx.Theme.current(), 'dark');
  assert.equal(api.theme.value, 'dark');
  assert.equal(store.get('theme'), 'dark');
  ctx.Theme.set('light');
  assert.equal(api.theme.value, 'light');
});
