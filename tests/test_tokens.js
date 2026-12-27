// Run with: node --test tests/test_tokens.js
// 设计令牌唯一来源守卫：所有主题变量只在 tokens.css 定义；app.css / studio.css 仅写规则。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('tokens.css 是唯一定义源且先于 app/studio 加载', () => {
  const html = read('static/spa/index.html');
  const t = html.indexOf('css/tokens.css');
  assert.ok(t > 0, 'index.html 缺 tokens.css');
  assert.ok(t < html.indexOf('css/app.css'), 'tokens.css 应在 app.css 之前');
  assert.ok(t < html.indexOf('css/studio.css'), 'tokens.css 应在 studio.css 之前');
  const tk = read('static/spa/css/tokens.css');
  for (const v of ['--bg:', '--surface:', '--ink:', '--brand:', '--glass:', '--hairline:', '--seg:', '--shadow-1:', '--r-md:', '--ios-ease:']) {
    assert.ok(tk.includes(v), `tokens.css 缺规范变量 ${v}`);
  }
  assert.ok(tk.includes('html.dark {'), 'tokens.css 缺深色主题');
  for (const alias of ['--sf: var(--surface)', '--sf2: var(--surface-2)', '--ink2: var(--ink-2)', '--acc: var(--brand)', '--bad: var(--err)', '--shadow-sm: var(--shadow-1)', '--ink1: var(--ink)']) {
    assert.ok(tk.includes(alias), `tokens.css 缺别名 ${alias}`);
  }
  assert.ok(tk.includes('--el-color-primary: #3b6bff'), 'tokens.css 应包含 EP 主题映射');
});

test('app.css / studio.css 不再重定义主题令牌（层叠不再分裂）', () => {
  for (const f of ['static/spa/css/app.css', 'static/spa/css/studio.css']) {
    const s = read(f);
    for (const name of ['--bg', '--surface', '--ink', '--brand', '--glass', '--hairline', '--seg', '--shadow-1']) {
      const re = new RegExp(`${name}\\s*:`);
      assert.ok(!re.test(s), `${f} 仍重定义了 ${name}`);
    }
  }
});

test('所有 var(--x) 引用的 CSS 变量均有定义', () => {
  const dir = path.join(root, 'static/spa/css');
  const all = fs.readdirSync(dir).filter((f) => f.endsWith('.css')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  const defs = new Set([...all.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  const uses = new Set([...all.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]));
  const missing = [...uses].filter((v) => !defs.has(v) && v !== '--el-color-info');
  assert.deepEqual(missing, [], `存在未定义变量：${missing.join(', ')}`);
});
