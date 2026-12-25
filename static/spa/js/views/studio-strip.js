// studio v10 · 顶条（B）：返回 + 项目名/类型/进度 + 画布/成稿预览切换 + 落章/检索/沉浸/导出/项目菜单。
// 样式来自 studio.css（.st-strip 系列）。纯展示 + 事件：数据由壳持有，本组件不发请求。
window.Views = window.Views || {};

Views.studioStrip = {
  props: {
    project: { type: Object, default: null },
    detail: { type: Object, default: null },
    line: { type: String, default: '' },
    view: { type: String, default: 'canvas' },
  },
  emits: ['new', 'tasks', 'theme', 'add-chapter', 'palette', 'zen', 'back', 'view', 'bible', 'export', 'delete-project'],
  template: `
    <div class="st-strip">
      <top-tabs />
      <button v-if="project" type="button" class="st-backbtn" :title="tip.back" @click="$emit('back')">
        <svg class="ic" viewBox="0 0 16 16"><path d="M10 3.5 5.5 8 10 12.5"/></svg>
      </button>
      <div class="st-proj">
        <span class="st-ti" :title="title || 'Drawthings Studio'">{{ title || 'Drawthings Studio' }}</span>
        <span v-if="kindMark" class="st-kind">{{ kindMark }}</span>
        <span v-if="project" class="st-goal" :title="goalText">
          <span class="st-bar"><i :style="{ width: pct + '%' }"></i></span>
          <span class="st-goaltxt">{{ goalText }}</span>
        </span>
      </div>
      <div class="st-vtabs" role="tablist">
        <button type="button" class="st-vtab" :class="{ 'st-on': view !== 'preview' }" @click="$emit('view', 'canvas')">
          <svg class="ic" viewBox="0 0 16 16"><path d="M2.5 3.5h11v9h-11zM2.5 6.5h11M6.5 6.5v6"/></svg>{{ tip.canvas }}
        </button>
        <button type="button" class="st-vtab" :class="{ 'st-on': view === 'preview' }" @click="$emit('view', 'preview')">
          <svg class="ic" viewBox="0 0 16 16"><path d="M1.5 8s2.4-4 6.5-4 6.5 4 6.5 4-2.4 4-6.5 4-6.5-4-6.5-4z"/><circle cx="8" cy="8" r="1.7"/></svg>{{ tip.preview }}
        </button>
      </div>
      <span style="flex:1"></span>
      <button type="button" class="st-btn" :title="tip.new" @click="$emit('new')">
        <svg class="ic" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"/></svg>{{ tip.new }}
      </button>
      <button type="button" class="st-ib" :title="tip.tasks" @click="$emit('tasks')">
        <svg class="ic" viewBox="0 0 16 16"><path d="M5 4h9M5 8h9M5 12h9M2.5 4h.01M2.5 8h.01M2.5 12h.01"/></svg><span v-if="running" class="st-b">{{ running }}</span>
      </button>
      <button type="button" class="st-ib" :title="tip.theme" @click="$emit('theme')">
        <svg class="ic" viewBox="0 0 16 16"><path d="M13 9.5A5.5 5.5 0 1 1 6.5 3a4.5 4.5 0 0 0 6.5 6.5z"/></svg>
      </button>
      <template v-if="project">
      <button type="button" class="st-ib" :title="tip.addChapter" @click="$emit('add-chapter')">
        <svg class="ic" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"/></svg>
      </button>
      <button type="button" class="st-ib" :title="tip.palette" @click="$emit('palette')">
        <svg class="ic" viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.4"/><path d="M10.4 10.4L14 14"/></svg>
      </button>
      <button type="button" class="st-ib" :title="tip.zen" @click="$emit('zen')">
        <svg class="ic" viewBox="0 0 16 16"><path d="M2.5 12.5l1-3.5 8-8 2.5 2.5-8 8z M2.5 12.5L5 12"/></svg>
      </button>
      <button type="button" class="st-btn st-pri st-exportbtn" @click="$emit('export')">
        <svg class="ic" viewBox="0 0 16 16"><path d="M8 2.5v7M5 6.5l3 3 3-3M2.5 11.5v2h11v-2"/></svg>{{ tip.export }}
      </button>
      <details class="st-pmenu">
        <summary class="st-ib" :title="tip.more" :aria-label="tip.more">
          <svg class="ic" viewBox="0 0 16 16"><circle cx="3.5" cy="8" r="1"/><circle cx="8" cy="8" r="1"/><circle cx="12.5" cy="8" r="1"/></svg>
        </summary>
        <div class="st-pmenu-pop">
          <button type="button" class="st-pmenuitem" @click.prevent="$emit('bible'); closeMenu($event)">{{ tip.bible }}</button>
          <button type="button" class="st-pmenuitem st-danger" @click.prevent="$emit('delete-project'); closeMenu($event)">{{ tip.del }}</button>
        </div>
      </details>
      </template>
    </div>
  `,
  setup(props) {
    const { computed } = Vue;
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
      palette: StUI.t('检索 ⌘K', 'Search ⌘K'),
      zen: StUI.t('沉浸', 'Focus mode'),
      back: StUI.t('返回', 'Back'),
      canvas: StUI.t('画布', 'Canvas'),
      preview: StUI.t('成稿预览', 'Export preview'),
      export: StUI.t('导出', 'Export'),
      bible: StUI.t('设定集', 'Story bible'),
      del: StUI.t('删除项目', 'Delete project'),
      more: StUI.t('更多', 'More'),
      new: StUI.t('新建项目', 'New project'),
      tasks: StUI.t('工单', 'Tasks'),
      theme: StUI.t('夜 / 昼', 'Night / Day'),
    }));
    const running = computed(() => (window.Tasks ? Tasks.activeCount() : 0));
    function closeMenu(e) {
      try {
        const d = e && e.target && e.target.closest && e.target.closest('details.st-pmenu');
        if (d) d.open = false;
      } catch (err) { /* ignore */ }
    }
    return { title, kindMark, words, goal, pct, goalText, tip, running, closeMenu };
  },
};
