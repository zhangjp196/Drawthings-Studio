// /new/novel：新建小说创作（页面头 + 横向流程条 + 居中表单卡；与漫画/短剧版完全独立）
window.Views = window.Views || {};
Views.newNovel = {
  components: { 'create-form-novel': Views.createFormNovel },
  template: `
    <div class="page new-page">
      <div class="ds-page-head">
        <div>
          <div class="ds-eyebrow">{{ I18N.t('nav.groupCreate') }}</div>
          <h1>{{ I18N.t('new.novelTitle') }}</h1>
          <p class="ds-page-sub">{{ I18N.t('new.novelHint') }}</p>
        </div>
        <div class="ds-page-actions">
          <el-button @click="router.back()">{{ I18N.t('new.back') }}</el-button>
        </div>
      </div>

      <div class="new-flow">
        <div class="new-flow-step" v-for="(s, i) in steps" :key="i"><b>{{ i + 1 }}</b><span>{{ s }}</span></div>
      </div>

      <section class="new-card">
        <div class="new-card-head">
          <span class="ds-eyebrow">{{ I18N.t('new.flow1') }}</span>
          <el-tag size="small" type="warning" effect="light">{{ I18N.t('proj.novel') }}</el-tag>
        </div>
        <create-form-novel @created="go" />
        <p class="hint" style="margin-top: 16px;">{{ I18N.t('new.guideHint') }}</p>
      </section>
    </div>
  `,
  setup() {
    const steps = computed(() => [
      I18N.t('new.flow1'), I18N.t('new.flowN2'), I18N.t('new.flowN3'), I18N.t('new.flowN4'),
    ]);
    return { steps, go: (id) => router.push('/novel/' + id) };
  },
};