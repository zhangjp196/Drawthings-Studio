// 章节卡片（手风琴）· 小说版：折叠=序号+标题+摘要+状态；展开=标题/摘要/正文编辑 + 保存/生成正文。
// 与漫画/短剧版完全独立：本卡片媒体固定为纯文字（无图片/视频/评分逻辑）。
window.Views = window.Views || {};
Views.chapterCardNovel = {
  props: {
    chapter: { type: Object, required: true },
    expanded: { type: Boolean, default: false },
    noToggle: { type: Boolean, default: false },   // 常显详情、不可折叠
    busy: { type: Boolean, default: false },       // 该章正在生成正文（父级任务事件驱动）
  },
  emits: ['toggle', 'save', 'regen', 'versions'],
  template: `
    <el-card class="chapter" shadow="never" :class="{ 'is-expanded': expanded }">
      <div class="ch-head" :class="{ 'no-toggle': noToggle }" @click="!noToggle && $emit('toggle')">
        <div class="ch-headtitle">
          <b>{{ I18N.t('novel.ch', chapter.index + 1) }} · {{ chapter.title || I18N.t('novel.chPending') }}</b>
          <span class="sub muted small">{{ chapter.summary || I18N.t('novel.chPending') }}</span>
        </div>
        <span class="ch-tags">
          <el-tag size="small" :type="statusType" effect="light">{{ statusLabel }}</el-tag>
        </span>
        <span v-if="!noToggle" class="ch-chev">{{ expanded ? '⌄' : '›' }}</span>
      </div>

      <div v-show="expanded" class="ch-detail">
        <div class="ch-detail-body">
          <el-alert v-if="chapter.status === 'error'" type="error" :closable="false" class="mb8" :title="I18N.t('novel.chFail', chapter.error)" />
          <el-form label-position="top">
            <el-form-item :label="I18N.t('novel.chTitle')">
              <el-input v-model="title" size="small" />
            </el-form-item>
            <el-form-item :label="I18N.t('novel.chSummary')">
              <el-input v-model="summary" type="textarea" :rows="3" />
            </el-form-item>
            <el-form-item :label="I18N.t('novel.chContent')">
              <el-input v-model="content" type="textarea" :rows="12" :placeholder="I18N.t('novel.chContentPh')" />
            </el-form-item>
          </el-form>
          <div class="actions">
            <el-button size="small" type="primary" :loading="busy" @click="$emit('regen', chapter)">
              {{ chapter.content ? I18N.t('novel.chRegen') : I18N.t('novel.chGen') }}
            </el-button>
            <el-button size="small" @click="$emit('versions', chapter)">{{ I18N.t('novel.chVersions') }}</el-button>
            <el-button size="small" :loading="busy" @click="doSave">{{ I18N.t('novel.chSave') }}</el-button>
          </div>
        </div>
      </div>
    </el-card>
  `,
  setup(props, { emit }) {
    const title = ref(props.chapter.title || '');
    const summary = ref(props.chapter.summary || '');
    const content = ref(props.chapter.content || '');

    // 父级 load / 任务事件刷新 chapter 后，同步本地编辑框（未展开的章不丢用户输入：以父级数据为准）
    watch(() => props.chapter, (c) => {
      title.value = c.title || '';
      summary.value = c.summary || '';
      content.value = c.content || '';
    });

    const statusType = computed(() => {
      if (props.chapter.status === 'done') return 'success';
      if (props.chapter.status === 'error') return 'danger';
      return 'info';
    });
    const statusLabel = computed(() => {
      if (props.chapter.status === 'done') return I18N.t('novel.chDone');
      if (props.chapter.status === 'error') return I18N.t('novel.chError');
      return I18N.t('novel.chPending');
    });

    function doSave() {
      emit('save', { index: props.chapter.index, title: title.value, summary: summary.value, content: content.value });
    }
    return { title, summary, content, statusType, statusLabel, doSave };
  },
};
