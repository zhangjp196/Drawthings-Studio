// Run with: node --test tests/test_i18n_keys.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('dialog and work LoRA translations exist in both languages', () => {
  const warnings = [];
  const storage = new Map();
  const ctx = {
    console: { warn: (...args) => warnings.push(args.join(' ')) },
    document: { documentElement: { setAttribute: () => {} }, title: '' },
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
  };
  ctx.window = ctx;
  ctx.Vue = { ref: value => ({ value }) };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../static/spa/js/i18n.js'), 'utf8'), ctx);
  const keys = ['cfg.tabGeneral', 'cfg.tabAdvanced', 'cfg.tabImage', 'cfg.tabVideo',
    'mc.tabGeneral', 'mc.tabImage', 'mc.tabVideo', 'd.scoreAutoHint',
    'cfg.loraInherit', 'cfg.loraWorkHint',
    'cfg.temperature', 'cfg.temperatureHint', 'cfg.temperatureInvalid',
    'cfg.contextLength', 'cfg.contextLengthHint', 'cfg.contextLengthInvalid',
    'tc.filterAll', 'tc.filterRunning', 'tc.filterFailed',
    'p.globalChars', 'p.charToGlobal', 'p.charToSeason', 'p.charMoveTarget',
    'p.tabBasic', 'p.tabCover', 'p.globalCharsGen', 'p.chDetailTab',
    'clip.copy', 'clip.cut', 'clip.paste', 'clip.copyImage', 'clip.saveImage'];
  keys.push('mc.kind', 'mc.kindVisual', 'mc.kindNovel', 'mc.kindNovelHint',
    'mc.typeNovel', 'mc.tagNovel',
    'mw.tagNovel', 'mw.phNovel', 'mw.tabNovelExport', 'mw.exportTxt', 'mw.novelExportHint');
  for (const lang of ['zh', 'en']) {
    ctx.I18N.set(lang);
    for (const key of keys) assert.notEqual(ctx.I18N.t(key), key, `${lang} missing ${key}`);
  }
  assert.deepEqual(warnings, []);
});
