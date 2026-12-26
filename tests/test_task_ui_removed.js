// Run with: node --test tests/test_task_ui_removed.js
// 工单界面与工单机制入口已整体移除：任务中心 dock/抽屉、顶条工单按钮与角标、sheet tasks 模式、
// ⌘K / 调色板 / 左栏 / 状态栏的任务入口都不得回归（后端任务执行 Tasks/JSSE 保留，不属 UI 层）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('任务中心组件、脚本与样式已彻底移除', () => {
  assert.ok(!fs.existsSync(path.join(root, 'static/spa/js/views/task-center.js')), 'task-center.js 应已删除');
  const index = read('static/spa/index.html');
  assert.ok(!index.includes('task-center.js'), 'index.html 不应再加载 task-center.js');
  const app = read('static/spa/js/app.js');
  assert.ok(!app.includes('<task-center'), 'app 不应渲染 task-center');
  assert.ok(!app.includes('taskCenter'), 'app 不应注册 taskCenter');
  assert.ok(!app.includes('openTasks') && !app.includes('ds-task-btn'), '旧外壳任务按钮应已移除');
  assert.ok(!app.includes("nav.tasks") && !app.includes("status.tasks") && !app.includes("cmd.tasks"), '任务入口文案键应不再被引用');
  const css = read('static/spa/css/app.css');
  assert.ok(!css.includes('.tc-row') && !css.includes('.ds-task-btn') && !css.includes('.ds-count'), '任务中心样式应已清理');
  const tasks = read('static/spa/js/tasks.js');
  assert.ok(!tasks.includes('centerOpen'), 'Tasks.ui.centerOpen 抽屉开关应已移除');
});

test('studio 顶条 / 左栏 / 调色板 / sheet 不再含工单入口', () => {
  const strip = read('static/spa/js/views/studio-strip.js');
  assert.ok(!strip.includes('工单') && !strip.includes("'tasks'") && !strip.includes('running'), '顶条工单按钮与角标应已移除');
  const rail = read('static/spa/js/views/studio-rail.js');
  assert.ok(!rail.includes('工单') && !rail.includes('Tasks.activeCount'), '左栏工单角标应已移除');
  const palette = read('static/spa/js/views/studio-palette.js');
  assert.ok(!palette.includes('工单') && !palette.includes("['tasks'"), '调色板工单动作应已移除');
  const sheet = read('static/spa/js/views/studio-sheet.js');
  assert.ok(!sheet.includes("mode === 'tasks'") && !sheet.includes('taskJobs') && !sheet.includes('工单'), 'sheet 工单模式应已移除');
  const studio = read('static/spa/js/views/studio.js');
  assert.ok(!studio.includes("openSheet('tasks')") && !studio.includes('@tasks='), 'studio 不应再绑定工单入口');
});
