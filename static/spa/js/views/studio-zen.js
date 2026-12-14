// 创作外壳 · 沉浸写作（v10 zen）：大标题 / 摘要 / 正文 textarea + 底部字数与今日打卡。
// 契约：props chapter；emits save({title,summary,content})、close。正文输入增量走 StUI.addDaily，
// 关闭（含壳侧 Esc 卸载）时把未保存的本地副本一次性 emit 出去，避免丢稿。
window.Views = window.Views || {};

Views.studioZen = {
  props: {
    chapter: { type: Object, default: () => ({}) },
  },
  emits: ['save', 'close'],
  template: `
    <div class="st-zen st-on">
      <div class="st-wrap">
        <input class="st-t" type="text" :value="title" :placeholder="T('章节标题', 'Chapter title')"
               @input="onField('title', $event)" />
        <input class="st-su" type="text" :value="summary" :placeholder="T('摘要', 'Summary')"
               @input="onField('summary', $event)" />
        <textarea ref="bodyEl" :value="content" :placeholder="T('正文…', 'Start writing…')"
                  @input="onContent($event)"></textarea>
        <div class="st-foot">
          <span>{{ stats }}</span>
          <span>{{ dailyText }}</span>
          <span class="st-esc" @click="close()">{{ T('Esc 退出', 'Esc to exit') }}</span>
        </div>
      </div>
    </div>
  `,
  setup(props, { emit }) {
    const { ref, computed, onMounted, onBeforeUnmount, nextTick } = Vue;
    const T = (zh, en) => StUI.t(zh, en);
    const title = ref('');
    const summary = ref('');
    const content = ref('');
    const bodyEl = ref(null);
    let lastLen = 0;   // 上一次正文长度，用于算 addDaily 的增量
    let dirty = false; // 有未 emit 的本地改动

    function init() {
      const c = props.chapter || {};
      title.value = c.title || '';
      summary.value = c.summary || '';
      content.value = c.content || '';
      lastLen = content.value.length;
      dirty = false;
    }

    const target = computed(() => {
      const c = props.chapter || {};
      return Number(c.target || (StUI.state.cfg && StUI.state.cfg.chapterTarget) || 1200);
    });
    const stats = computed(() => `${content.value.length} / ${target.value} ${T('字', 'words')}`);
    const daily = computed(() => StUI.state.daily.chars);
    const dailyText = computed(() => `${T('今日', 'Today')} +${daily.value} ${T('字', 'words')}`);

    function onField(k, e) {
      const v = String((e && e.target && e.target.value) || '');
      if (k === 'title') title.value = v;
      else if (k === 'summary') summary.value = v;
      dirty = true;
    }
    function onContent(e) {
      const v = String((e && e.target && e.target.value) || '');
      content.value = v;
      const d = v.length - lastLen;
      if (d > 0) StUI.addDaily(d); // 只记净增，与原型一致
      lastLen = v.length;
      dirty = true;
    }

    function snapshot() {
      return { title: title.value, summary: summary.value, content: content.value };
    }
    function save() {
      if (!dirty) return;
      dirty = false;
      emit('save', snapshot());
    }
    function close() {
      save();
      emit('close');
    }

    onMounted(() => {
      nextTick(() => {
        try {
          if (bodyEl.value) bodyEl.value.focus();
        } catch (e) { /* 无头环境忽略 */ }
      });
    });
    // 壳侧 Esc 直接卸载时兜底：把未保存的草稿交出去
    onBeforeUnmount(() => { save(); });

    init();
    return { title, summary, content, bodyEl, stats, dailyText, onField, onContent, save, close, T };
  },
};
