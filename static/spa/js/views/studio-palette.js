// 创作外壳 · ⌘K 检索面板（v10 palette）：节点（章标题）→ 动作（13 项固定）→ 全文（正文命中）→ 项目。
// ↑↓ 移动高亮、Enter 执行、点击执行；空态「无结果 / No results」；挂载自动聚焦。
// 契约：props chapters/ideas/bible/projects/line；emits jump({type,id})、action(name)。
window.Views = window.Views || {};

Views.studioPalette = {
  props: {
    chapters: { type: Array, default: () => [] },
    ideas: { type: Array, default: () => [] },
    bible: { type: Array, default: () => [] },
    projects: { type: Array, default: () => [] },
    line: { type: String, default: 'novel' },
  },
  emits: ['jump', 'action'],
  template: `
    <div class="st-pal st-on">
      <input ref="qEl" class="st-q" type="text" v-model="q"
             :placeholder="T('检索节点 / 动作 / 项目…', 'Search chapters, actions, projects…')"
             @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)" @keydown.enter.prevent="run()" />
      <div class="st-items">
        <div v-for="(it, i) in items" :key="i" class="st-it" :class="{ 'st-on': i === idx }"
             @click="runAt(i)">
          <span>{{ it.label }}</span>
          <span class="st-g">{{ it.group }}</span>
        </div>
        <div v-if="!items.length" style="color:var(--ink3);text-align:center;padding:20px">
          {{ T('无结果', 'No results') }}
        </div>
      </div>
    </div>
  `,
  setup(props, { emit }) {
    const { ref, computed, watch, onMounted, nextTick } = Vue;
    const T = (zh, en) => StUI.t(zh, en);
    const q = ref('');
    const idx = ref(0);
    const qEl = ref(null);

    // 动作名是壳的动作总线契约，顺序与原型一致；label 参与检索。
    const ACTIONS = [
      ['add-chapter', T('落一章', 'Add chapter')],
      ['add-season', T('加一季', 'Add season')],
      ['add-idea', T('灵感卡', 'Idea card')],
      ['gen', T('生成当前', 'Generate current')],
      ['zen', T('沉浸', 'Zen')],
      ['export', T('导出', 'Export')],
      ['tasks', T('工单', 'Tasks')],
      ['micro', T('微创作', 'Micro')],
      ['outline', T('大纲', 'Outline')],
      ['tidy', T('排布', 'Tidy')],
      ['bible', T('设定集', 'Bible')],
      ['new', T('新建', 'New')],
      ['fit', T('适配视图', 'Fit view')],
    ];

    const kw = computed(() => String(q.value || '').trim().toLowerCase());
    const hit = (s) => {
      const k = kw.value;
      return !k || String(s == null ? '' : s).toLowerCase().includes(k);
    };
    const chapterTitle = (c) => String((c && c.title) || '') || T('未命名', 'Untitled');

    const items = computed(() => {
      const out = [];
      const k = kw.value;
      // 1) 节点：章标题匹配
      (props.chapters || []).forEach((c) => {
        if (hit(chapterTitle(c))) out.push({ group: T('节点', 'Node'), label: chapterTitle(c), type: 'chapter', id: c.index });
      });
      // 2) 动作：固定 13 项
      ACTIONS.forEach(([name, label]) => {
        if (hit(label)) out.push({ group: T('动作', 'Action'), label, action: name });
      });
      // 3) 全文：有查询词才扫正文，命中显示上下文片段
      if (k) {
        (props.chapters || []).forEach((c) => {
          const text = String((c && c.content) || '');
          const i = text.toLowerCase().indexOf(k);
          if (i < 0) return;
          out.push({
            group: T('全文', 'Full text'),
            label: `${chapterTitle(c)} · ${text.slice(Math.max(0, i - 10), i + 14)}`,
            type: 'chapter',
            id: c.index,
          });
        });
      }
      // 4) 项目：其它项目标题（壳负责把当前项目排除后传入）
      (props.projects || []).forEach((p) => {
        const t = String((p && (p.title || p.origin)) || '') || T('未命名', 'Untitled');
        if (hit(t)) out.push({ group: T('项目', 'Project'), label: t, type: 'project', id: p.id });
      });
      return out;
    });

    watch(q, () => { idx.value = 0; });
    watch(() => items.value.length, (n) => {
      if (idx.value > n - 1) idx.value = Math.max(0, n - 1);
    });

    function move(d) {
      const n = items.value.length;
      if (!n) return;
      idx.value = Math.max(0, Math.min(n - 1, idx.value + d)); // 原型是钳制，不循环
    }
    function runAt(i) {
      idx.value = i;
      run();
    }
    function run() {
      const it = items.value[idx.value];
      if (!it) return;
      if (it.action) emit('action', it.action);
      else emit('jump', { type: it.type, id: it.id });
    }

    onMounted(() => {
      nextTick(() => {
        try {
          if (qEl.value) qEl.value.focus();
        } catch (e) { /* 无头环境忽略 */ }
      });
    });

    return { q, idx, qEl, items, move, run, runAt, T };
  },
};
