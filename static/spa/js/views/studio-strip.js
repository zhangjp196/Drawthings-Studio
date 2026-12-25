// studio v10 · 顶条（B）：项目名 + 类型标记 + 目标进度 + 四个图标钮 + 新建主按钮。
// 视觉唯一依据 prototype/studio-v10.html 的 .strip（48px），样式全部来自 studio.css（.st-strip 系列）。
// 纯展示 + 事件：数据（project/detail/line）由壳持有，本组件不发请求。
window.Views = window.Views || {};

Views.studioStrip = {
  props: {
    project: { type: Object, default: null },
    detail: { type: Object, default: null },
    line: { type: String, default: '' },
  },
  emits: ['add-chapter', 'add-idea', 'palette', 'zen', 'new', 'back'],
  template: `
    <div class="st-strip">
      <button type="button" class="st-backbtn" :title="tip.back" @click="$emit('back')">
        <svg class="ic" viewBox="0 0 16 16"><path d="M10 3.5 5.5 8 10 12.5"/></svg>
      </button>
      <span class="st-ti" :title="title">{{ title }}</span>
      <span v-if="kindMark" class="st-kind">{{ kindMark }}</span>
      <span class="st-goal">
        <span class="st-bar"><i :style="{ width: pct + '%' }"></i></span>
        <span>{{ goalText }}</span>
      </span>
      <span style="flex:1"></span>
      <button type="button" class="st-ib" :title="tip.addChapter" @click="$emit('add-chapter')">
        <svg class="ic" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"/></svg>
      </button>
      <button type="button" class="st-ib" :title="tip.addIdea" @click="$emit('add-idea')">
        <svg class="ic" viewBox="0 0 16 16"><path d="M3 3h10v7l-3 3H3zM10 13v-3h3"/></svg>
      </button>
      <button type="button" class="st-ib" :title="tip.palette" @click="$emit('palette')">
        <svg class="ic" viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.4"/><path d="M10.4 10.4L14 14"/></svg>
      </button>
      <button type="button" class="st-ib" :title="tip.zen" @click="$emit('zen')">
        <svg class="ic" viewBox="0 0 16 16"><path d="M2.5 12.5l1-3.5 8-8 2.5 2.5-8 8z M2.5 12.5L5 12"/></svg>
      </button>
      <button type="button" class="st-btn st-pri" @click="$emit('new')">
        <svg class="ic" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"/></svg>{{ tip.new }}
      </button>
    </div>
  `,
  setup(props) {
    const { computed, ref } = Vue;
    const lineKey = () => props.line || (props.project && props.project.kind) || '';
    const title = computed(() => {
      const p = props.project;
      return (p && (p.title || p.origin)) || '';
    });
    const kindMark = computed(() => {
      const k = lineKey();
      return k ? `${StUI.unit(k, 'season')}/${StUI.unit(k, 'chapter')}` : '';
    });
    const words = computed(() => StUI.words(props.detail));
    // 三线差异：小说看「已写/目标 字」，漫画/短剧看「已成/总数 章(片段)」——字数对它们无意义
    const isNovel = computed(() => (lineKey() || 'novel') === 'novel');
    const chs = computed(() => (props.detail && props.detail.chapters) || []);
    const doneN = computed(() => chs.value.filter((c) => c.status === 'done').length);
    const totalN = computed(() => chs.value.length);
    const goal = computed(() => {
      const g = Number(StUI.state.cfg.goal);
      return Number.isFinite(g) && g > 0 ? g : 0;
    });
    const pct = computed(() => {
      if (!isNovel.value) return totalN.value ? Math.round((doneN.value / totalN.value) * 100) : 0;
      return goal.value ? Math.min(100, Math.round((words.value / goal.value) * 100)) : 0;
    });
    const goalText = computed(() => {
      if (!isNovel.value) return `${doneN.value} / ${totalN.value} ${StUI.unit(lineKey(), 'chapter')}`;
      return `${words.value.toLocaleString()} / ${goal.value.toLocaleString()} ${StUI.t('字', 'words')}`;
    });
    const tip = computed(() => ({
      addChapter: StUI.t('落一章', 'Add a chapter'),
      addIdea: StUI.t('灵感卡', 'Idea card'),
      palette: StUI.t('检索 ⌘K', 'Search ⌘K'),
      zen: StUI.t('沉浸', 'Focus mode'),
      new: StUI.t('新建', 'New'),
      back: StUI.t('返回', 'Back'),
    }));
    return { title, kindMark, words, goal, pct, goalText, tip };
  },
};
