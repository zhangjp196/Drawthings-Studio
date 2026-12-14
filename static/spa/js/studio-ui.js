// studio 共享工具层（v10）：语言、toast、打卡、备注、字数、设置。
// 全局单例 window.StUI；组件只读 StUI.state（Vue.reactive）即可响应式联动。
(function () {
  const KEY = 'ds-studio-v10';
  const isEn = () => !!(window.I18N && I18N.isEn && I18N.isEn());
  const today = () => new Date().toISOString().slice(0, 10);

  function load() {
    try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  const saved = load();

  const state = Vue.reactive({
    toasts: [],                                   // {id, msg, cls}
    notes: [],                                    // {who:'me'|'sys'|'ai', t}
    daily: Object.assign({ date: today(), chars: 0, streak: 0 }, saved.daily || {}),
    cfg: Object.assign({ goal: 20000, chapterTarget: 1200, dailyGoal: 1000, autoVer: true }, saved.cfg || {}),
    type: Object.assign({ f: 'song', lh: 2, ind: true }, saved.type || {}),
    gen: {},                                      // 章 index → {pct}
    tomorrow: saved.tomorrow || '',
  });
  if (state.daily.date !== today()) {             // 跨天清零
    state.daily.streak = state.daily.date ? (state.daily.streak || 0) + 1 : 1;
    state.daily.date = today();
    state.daily.chars = 0;
  }

  function persist() {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        daily: state.daily, cfg: state.cfg, type: state.type, tomorrow: state.tomorrow,
      }));
    } catch (e) { /* 隐私模式忽略 */ }
  }

  // 双语：zh 必填，en 缺省回落 zh（原型文案即中文，英文按需补）
  function t(zh, en) { return isEn() && en ? en : zh; }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
  }

  let toastSeq = 0;
  function toast(msg, cls) {
    const id = ++toastSeq;
    state.toasts.push({ id, msg, cls: cls || '' });
    setTimeout(() => {
      const i = state.toasts.findIndex((x) => x.id === id);
      if (i >= 0) state.toasts.splice(i, 1);
    }, 3200);
  }

  function pushNote(who, text) {
    state.notes.push({ who, t: text });
    if (state.notes.length > 30) state.notes.splice(0, state.notes.length - 30);
  }

  const MILESTONES = [100, 500, 1000, 2000];
  const said = {};
  function addDaily(n) {
    if (!n || n <= 0) return;
    const before = state.daily.chars;
    state.daily.chars += n;
    MILESTONES.forEach((m) => {
      if (before < m && state.daily.chars >= m && !said[m]) {
        said[m] = 1;
        toast(t(`今日头 ${m} 字，写得不错`, `${m} words today — nice going`), 'ok');
      }
    });
    if (state.daily.chars >= 600 && !said.rest) {
      said.rest = 1;
      setTimeout(() => toast(t('写了一阵，舒展一下、喝口水吧', 'You have written a while — stretch and drink some water')), 700);
    }
    persist();
  }

  function fmtT() {
    const h = new Date().getHours();
    const w = h < 6 ? t('夜稿', 'night draft') : h < 12 ? t('晨稿', 'morning draft')
      : h < 18 ? t('午稿', 'noon draft') : t('晚稿', 'evening draft');
    const d = new Date();
    return `${w} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function greet() {
    const h = new Date().getHours();
    if (h < 6) return t('夜深了，记得休息', 'Late night — remember to rest');
    if (h < 12) return t('早安，今天也写一点', 'Good morning — write a little today');
    if (h < 18) return t('下午好，继续写', 'Good afternoon — keep going');
    return t('晚上好，写一段也好', 'Good evening — even one paragraph counts');
  }

  function words(p) {
    return ((p && p.chapters) || []).reduce((a, c) => a + ((c.content || '').length), 0);
  }

  function kindLabel(k, short) {
    if (k === 'comic') return short ? t('漫', 'C') : t('漫画', 'Comic');
    if (k === 'drama') return short ? t('剧', 'D') : t('短剧', 'Short');
    return short ? t('文', 'N') : t('小说', 'Novel');
  }
  // 短剧把「章/季」叫「片段/集」
  function unit(k, which) {
    if (k === 'drama') return which === 'season' ? t('集', 'ep') : t('片段', 'clip');
    return which === 'season' ? t('季', 'season') : t('章', 'ch');
  }

  function setSetting(patch) { Object.assign(state.cfg, patch); persist(); }
  function setType(patch) { Object.assign(state.type, patch); persist(); }

  window.StUI = {
    state, t, esc, toast, pushNote, addDaily, fmtT, greet, words, kindLabel, unit,
    persist, setSetting, setType, isEn,
  };
})();
