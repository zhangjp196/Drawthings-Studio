// 免构建 SPA 的 JS 必须全部可解析：一个语法错误就会让整页白屏（上次 studio.js 缺闭合括号事故）
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..', 'static', 'spa', 'js');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

test('所有 SPA JS 文件语法可解析（防白屏）', () => {
  const files = walk(ROOT);
  assert.ok(files.length > 20, 'SPA JS 文件数量异常');
  const bad = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    try {
      // 仅做语法解析，不执行
      new vm.Script(src, { filename: f });
    } catch (e) {
      bad.push(`${path.relative(ROOT, f)}: ${e.message}`);
    }
  }
  assert.deepStrictEqual(bad, [], `存在语法错误的文件：\n${bad.join('\n')}`);
});