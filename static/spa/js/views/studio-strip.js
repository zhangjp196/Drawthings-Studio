// 创作外壳 · 顶条（v10 strip，48px）：标题 + 类型 chip + 章节完成度进度条 + 四个动作按钮。
// 纯展示 + 事件：数据（project/detail）由父级持有，本组件只发 add-chapter / idea / zen / palette。
window.Views = window.Views || {};

Views.studioStrip = {
  props: {
    project: { type: Object, default: null },
    detail: { type: Object, default: null },
  },
  emits: ['add-chapter', 'idea', 'zen', 'palette'],
  template: `
    <div class="su-strip">
      <span class="su-title">{{ (project && (project.title || project.origin)) || I18N.t('common.unnamed') }}</span>
      <span v-if="project" class="su-kind" :class="project.kind">{{ kindLabel(project.kind) }}</span>
      <span class="su-goal" v-if="detail">
        <span class="su-bar"><i :style="{ width: donePct + '%' }"></i></span>
        <span class="su-goal-t">{{ done }} / {{ total }}</span>
      </span>
      <span class="su-sp"></span>
      <button type="button" class="su-ib" :title="I18N.t('strip.addChapter')" @click="$emit('add-chapter')"><ds-icon name="plus" /></button>
      <button type="button" class="su-ib" :title="I18N.t('strip.idea')" @click="$emit('idea')"><ds-icon name="sparkle" /></button>
      <button type="button" class="su-ib" :title="I18N.t('strip.palette')" @click="$emit('palette')"><ds-icon name="search" /></button>
      <button type="button" class="su-ib" :title="I18N.t('strip.zen')" @click="$emit('zen')"><ds-icon name="moon" /></button>
    </div>
  `,
  setup(props) {
    const kindLabel = (k) => I18N.t('proj.' + k);
    const chapters = computed(() => (props.detail && props.detail.chapters) || []);
    const total = computed(() => chapters.value.length);
    const done = computed(() => chapters.value.filter((c) => c.status === 'done').length);
    const donePct = computed(() => (total.value ? Math.round((done.value / total.value) * 100) : 0));
    return { kindLabel, chapters, total, done, donePct };
  },
};