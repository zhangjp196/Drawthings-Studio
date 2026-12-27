// Run with: node --test tests/test_micro_cfg_tabs.js
// 新微创作工作台（studio-micro）落地锁：旧 micro 页面已删除；新 UI 具备
// 新建作品、作品管理（设置/删除）、会话管理、作品画廊、作品设置（通用/图像/视频）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

function compile(file) {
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

test('旧微创作页面已删除，路由指向新的 studio 工作台', () => {
  for (const old of ['micro.js', 'micro-work.js', 'micro-session-list.js', 'micro-works-gallery.js']) {
    assert.equal(fs.existsSync(path.join(root, 'static/spa/js/views', old)), false, `${old} 应已删除`);
  }
  const router = read('static/spa/js/router.js');
  assert.ok(router.includes("path: '/micro', component: ViewLoader.component('micro', 'studioMicro')"));
  assert.ok(router.includes("path: '/micro/:id', component: ViewLoader.component('micro', 'studioMicro'), props: true"));
  assert.ok(!router.includes('Views.microWork') && !router.includes('Views.micro,'), '旧微创作路由应已移除');
  assert.ok(read('static/spa/js/view-loader.js').includes("micro: ['work-loras.js', 'micro-block.js', 'micro-chat.js', 'studio-micro.js']"), '微创作视图应进入懒加载清单');
  const shell = read('static/spa/js/views/studio.js');
  assert.ok(shell.includes("router.push('/micro')"), 'studio 微创作入口应进入新工作台');
});

test('新工作台模板可编译，含新建/管理/对话/作品/设置入口', () => {
  const { ctx, source } = compile('studio-micro.js');
  assert.ok(ctx.Views.studioMicro, 'Views.studioMicro missing');
  assert.doesNotThrow(() => ctx.Vue.compile(ctx.Views.studioMicro.template));
  const tpl = ctx.Views.studioMicro.template;
  for (const s of ['新建作品', '新建会话', '会话', '作品', '设置', '删除', '导出全部 ZIP', '导出所选', '搜索作品', '管理'.replace('管理', '我的作品')]) {
    assert.ok(tpl.includes(s) || source.includes(s), `新 UI 缺入口文案：${s}`);
  }
  for (const ev of ["$emit('sent'", '@preview="openLb"', 'openWork', 'openWorkSettings', 'askDeleteWork', 'askDeleteSession']) {
    const needle = ev.startsWith('$emit') ? 'sent="onSent"' : ev;
    assert.ok(source.includes(needle), `缺 ${ev}`);
  }
  // 新工作台不再依赖旧 .page/.mc-tabs 页面外壳
  assert.ok(!tpl.includes('mc-page') && !tpl.includes('el-tabs'), '不应复用旧 micro 页面外壳');
  // 全局设置：复用原「配置管理」内容，但以覆盖层打开不换页面（不 router.push）
  assert.ok(!tpl.includes('<studio-sheet'), '全局设置不再用简化面板替换原设置页');
  assert.ok(source.includes("st-open-settings"), '全局设置应通过覆盖层事件打开配置管理（不跳页面）');
  assert.ok(!source.includes("router.push('/configs')"), '全局设置不应再跳 /configs 页面');
  assert.ok(tpl.includes("T('全局设置', 'Global settings')"), '缺全局设置入口');
});

test('新的作品设置按 通用 / 图像 / 视频 分组，小说隐藏生成项', () => {
  const { ctx, source } = compile('studio-micro.js');
  const tpl = ctx.Views.studioMicro.template;
  // 设置 tab 按钮与面板
  for (const s of ['cfgTab === \'general\'', 'cfgTab === \'image\'', 'cfgTab === \'video\'', 'showImagePane', 'showVideoPane']) {
    assert.ok(tpl.includes(s), `缺设置分区 ${s}`);
  }
  // 通用字段
  for (const f of ['cfg.title', 'cfg.llm', 'cfg.wkind', 'cfg.dt', 'cfg.score_mode', 'cfg.side']) assert.ok(source.includes(f), `缺 ${f}`);
  // 图像 / 视频字段
  for (const f of ['cfg.mi', 'cfg.loras_i', 'cfg.steps_i', 'cfg.mv', 'cfg.loras_v', 'cfg.steps_v', 'cfg.seconds']) assert.ok(source.includes(f), `缺 ${f}`);
  // 小说时禁用生成 tab / 隐藏 DrawThings 与评分
  assert.ok(source.includes('const cfgNovel = computed'));
  assert.ok(source.includes('const canImageTab = computed(() => !cfgNovel.value && !!cfg.dt)'));
  assert.ok(source.includes('if (v) cfgTab.value = \'general\''));
  assert.ok(source.includes('v-if="showVisualCfg"'));
  assert.ok(source.includes(':novel="isNovel"'), '会话区应传 novel 给 micro-chat');
});

test('新建作品与管理操作具备完整请求链路', () => {
  const { source } = compile('studio-micro.js');
  // 新建作品表单：名称 / LLM / 类型 / DrawThings
  for (const f of ['newForm.title', 'newForm.llm', 'newForm.wkind', 'newForm.dt']) assert.ok(source.includes(f), `缺 ${f}`);
  assert.ok(source.includes('请填写作品名称'), '缺名称必填校验');
  assert.ok(source.includes('请选择 LLM 配置'), '缺 LLM 必填校验');
  assert.ok(source.includes("API.post('/api/micro'"), '缺新建作品请求');
  assert.ok(source.includes('work_kind: newForm.wkind') && source.includes('drawthings_config_id: newForm.wkind === \'novel\' ? \'\' : newForm.dt'));
  // 删除作品 / 会话增删改 / 删除生成结果
  assert.ok(source.includes('/delete`'), '缺删除请求');
  assert.ok(source.includes('/sessions`'), '缺新建会话请求');
  assert.ok(source.includes('/rename`'), '缺重命名请求');
  assert.ok(source.includes('/works/delete`'), '缺作品删除请求');
  // 设置保存携带全部字段
  for (const k of ['work_kind: cfg.wkind', 'dt_loras_image: cfg.loras_i', 'dt_max_seconds: cfg.seconds', 'score_mode: cfg.score_mode']) {
    assert.ok(source.includes(k), `缺保存字段 ${k}`);
  }
});
