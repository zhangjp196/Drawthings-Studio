// 创作外壳 · 沉浸编辑（v10 zen）：标题 / 摘要输入 + 正文 textarea + 底部字数（len / target）。
// 纯编辑层：保存 emit 'save' {title,summary,content}，退出 emit 'close'（Esc 同 close）。
window.Views = window.Views || {};

Views.zenOverlay = {
  props: {
    chapter: { type: Object, default: () => ({}) },
  },
  emits: ['save', 'close'],
  template: `
    <div class="ze-wrap" @keydown.esc.stop.prevent="close()">
      <div class="ze-pane">
        <input class="ze-t" type="text" v-model="title" />
        <input class="ze-s" type="text" :placeholder="I18N.t('novel.chSummary')" v-model="summary" />
        <textarea class="ze-b" :placeholder="I18N.t('novel.chContentPh')" v-model="content"></textarea>
        <div class="ze-foot">
          <span class="ze-w">{{ stats }}</span>
          <span class="ze-esc">Esc</span>
          <button type="button" class="ze-btn" @click="close()">{{ I18N.t('zen.close') }}</button>
          <button type="button" class="ze-btn pri" @click="save()">{{ I18N.t('zen.save') }}</button>
        </div>
      </div>
    </div>
  `,
  setup(props, { emit }) {
    const title = ref(props.chapter.title || '');
    const summary = ref(props.chapter.summary || '');
    const content = ref(props.chapter.content || '');

    // 父级切换章节时同步本地草稿（避免把上一章内容带进下一章）。
    watch(() => props.chapter, (c) => {
      if (!c) return;
      title.value = c.title || '';
      summary.value = c.summary || '';
      content.value = c.content || '';
    });

    const target = computed(() => Number((props.chapter && props.chapter.target) || 0));
    const stats = computed(() => {
      const len = content.value.length;
      const t = target.value;
      return t > 0 ? len + ' / ' + t : String(len);
    });

    function save() {
      emit('save', { title: title.value, summary: summary.value, content: content.value });
    }
    function close() { emit('close'); }

    return { title, summary, content, target, stats, save, close };
  },
};