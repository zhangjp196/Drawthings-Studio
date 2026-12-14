// 创作外壳 · ⌘K 检索面板（v10 palette）：当前项目章节 / 灵感 / 设定集条目 + 其它项目（名称匹配）。
// ↑↓ 移动、Enter 跳转（emit 'jump' {type,id}）；空态 pal.empty。数据来自父级 ctx {detail, projects}。
window.Views = window.Views || {};

Views.studioPalette = {
  props: {
    ctx: { type: Object, default: () => ({}) },
  },
  emits: ['jump'],
  template: `
    <div class="pa-pop">
      <input ref="inputEl" class="pa-input" type="text" :placeholder="I18N.t('pal.ph')" v-model="q"
             @keydown.up.prevent="move(-1)" @keydown.down.prevent="move(1)" @keydown.enter.prevent="run()" />
      <div class="pa-items" v-if="items.length">
        <div v-for="(it, i) in items" :key="it.type + ':' + it.id" class="pa-it" :class="{ on: i === idx }"
             @click="runAt(i)" @mouseenter="idx = i">
          <span class="pa-label">{{ it.label }}</span>
          <span class="pa-group">{{ it.group }}</span>
        </div>
      </div>
      <div v-else class="pa-empty">{{ I18N.t('pal.empty') }}</div>
    </div>
  `,
  setup(props, { emit }) {
    const q = ref('');
    const idx = ref(0);
    const inputEl = ref(null);
    const kindLabel = (k) => I18N.t('proj.' + k);

    const items = computed(() => {
      const kw = String(q.value || '').trim().toLowerCase();
      const out = [];
      const d = props.ctx && props.ctx.detail;
      const curId = d && d.project && d.project.id;
      if (d) {
        (d.chapters || []).forEach((c) => {
          const t = String(c.title || '');
          if (!kw || t.toLowerCase().includes(kw)) {
            out.push({ type: 'chapter', id: c.index, label: t || I18N.t('common.unnamed'), group: I18N.t('novel.tabChapters') });
          }
        });
        (d.ideas || []).forEach((i) => {
          const t = String(i.text || '');
          if (!kw || t.toLowerCase().includes(kw)) {
            out.push({ type: 'idea', id: i.id, label: t || I18N.t('common.unnamed'), group: I18N.t('sheet.idea') });
          }
        });
        (d.bible || []).forEach((b) => {
          const t = String(b.name || '');
          const note = String(b.note || '');
          if (!kw || t.toLowerCase().includes(kw) || note.toLowerCase().includes(kw)) {
            out.push({ type: 'entry', id: b.id, label: t + (note ? ' · ' + note : ''), group: I18N.t('sheet.bible') });
          }
        });
      }
      ((props.ctx && props.ctx.projects) || []).forEach((p) => {
        if (p.id === curId) return; // 当前项目已由章节/灵感/设定集覆盖
        const t = String(p.title || p.origin || '');
        if (!kw || t.toLowerCase().includes(kw)) {
          out.push({ type: 'project', id: p.id, label: t || I18N.t('common.unnamed'), group: kindLabel(p.kind) });
        }
      });
      return out;
    });

    watch(items, () => { idx.value = 0; });

    function move(d) {
      const n = items.value.length;
      if (!n) return;
      idx.value = Math.max(0, Math.min(n - 1, idx.value + d));
    }
    function runAt(i) { idx.value = i; run(); }
    function run() {
      const it = items.value[idx.value];
      if (!it) return;
      emit('jump', { type: it.type, id: it.id });
    }

    onMounted(() => { try { if (inputEl.value) inputEl.value.focus(); } catch (e) { /* ignore */ } });

    return { q, idx, items, inputEl, move, run, runAt };
  },
};