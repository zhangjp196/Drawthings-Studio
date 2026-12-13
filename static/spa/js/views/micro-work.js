// 微创作作品页（外壳 / 编排）：页头 + 三个 tab（对话 / 作品 / 设置）。
// 三个 tab 的具体内容拆分为子组件：
//   - 对话 = micro-session-list（会话侧栏）+ micro-chat（消息流 + 输入 + SSE）
//   - 作品 = micro-works-gallery（媒体画廊：导出 / 批量删除）
//   - 设置 = 本组件内的作品选项表单（作用于全部会话）
// 本组件持有：作品数据、会话增删改（路由跳转）、作品选项、图片灯箱。
window.Views = window.Views || {};

Views.microWork = {
  components: {
    WorkLoras: Views.workLoras,
    MicroSessionList: Views.microSessionList,
    MicroChat: Views.microChat,
    MicroWorksGallery: Views.microWorksGallery,
  },
  props: ['id', 'sid'],
  template: `
    <div class="page mc-page" v-if="data">
      <div class="mc-head">
        <div>
          <el-tag size="small" :type="workTag.type" effect="plain">{{ workTag.label }}</el-tag>
          <h1 class="ptitle">{{ data.work.title || I18N.t('mw.unnamedWork') }}</h1>
        </div>
        <div class="proj-head-actions">
          <el-button @click="openCfg"><ds-icon name="settings" /> {{ I18N.t('mw.options') }}</el-button>
          <el-button @click="router.push('/micro')">{{ I18N.t('p.back') }}</el-button>
        </div>
      </div>

      <el-tabs v-model="tab" class="mc-tabs">
      <el-tab-pane :label="I18N.t('mw.tabChat')" name="chat">
      <div class="mc-pane mc-pane-chat">
      <div class="mc-body" :class="{ 'side-hidden': sideHidden }">
        <button v-if="sideHidden" type="button" class="mc-expand" :title="I18N.t('mw.expandTitle')" @click="setSide(false)">{{ I18N.t('mw.expand') }}</button>
        <micro-session-list :sessions="data.sessions" :sid="sid" :collapsed="sideHidden"
                            @select="pick" @new="openSess" @rename="askRename" @delete="delSess" @collapse="setSide" />
        <micro-chat :id="id" :sid="sid" :novel="isNovel" :vision="!!data.work.vision" :has-session="hasSession" :msgs="msgs"
                    @sent="load" @preview="openLb" />
      </div>
      </div>
      </el-tab-pane>

      <!-- ============ 作品（该作品下所有会话生成的媒体，图片 / 视频 分区：导出 + 多选批量删除）============ -->
      <!-- 小说作品：纯文字，此 tab 显示文本导出面板（全部会话文本合并为 TXT） -->
      <el-tab-pane :label="I18N.t('mw.tabWorks')" name="works">
        <div class="mc-pane mc-pane-scroll" v-if="isNovel">
          <div class="works-toolbar">
            <b class="muted small">{{ I18N.t('mw.tabNovelExport') }}</b>
            <div style="flex: 1"></div>
            <el-button type="primary" plain :loading="txtBusy" @click="exportTxt">{{ I18N.t('mw.exportTxt') }}</el-button>
          </div>
          <p class="hint">{{ I18N.t('mw.novelExportHint') }}</p>
        </div>
        <micro-works-gallery v-else-if="tab === 'works'" :id="id" @preview="openLb" @changed="load" />
      </el-tab-pane>

      </el-tabs>

      <el-dialog class="ds-tabbed-dialog" v-model="cfgDlg" :title="I18N.t('mw.options')" width="780px">
        <p class="hint">{{ I18N.t('mw.cfgHint') }}</p>
        <el-form label-position="top">
          <el-tabs v-model="cfgTab">
            <el-tab-pane :label="I18N.t('mc.tabGeneral')" name="general">
                <el-form-item :label="I18N.t('mc.fTitle')">
                  <el-input v-model="cfg.title" maxlength="200" :placeholder="I18N.t('mc.fTitlePh')" />
                </el-form-item>
                <el-form-item :label="I18N.t('mc.llm')">
                  <el-select v-model="cfg.llm" style="width: 100%">
                    <el-option v-for="c in data.llm_configs" :key="c.id" :value="c.id"
                               :label="c.name + '（' + c.model + '）'" />
                  </el-select>
                </el-form-item>
                <el-form-item :label="I18N.t('mc.kind')">
                  <el-select v-model="cfg.wkind" style="width: 100%">
                    <el-option :label="I18N.t('mc.kindVisual')" value="visual" />
                    <el-option :label="I18N.t('mc.kindNovel')" value="novel" />
                  </el-select>
                  <div class="hint" v-if="cfgNovel">{{ I18N.t('mc.kindNovelHint') }}</div>
                </el-form-item>
                <el-form-item v-if="!cfgNovel" :label="I18N.t('mc.dt')">
                  <el-select v-model="cfg.dt" clearable style="width: 100%">
                    <el-option value="" :label="I18N.t('mw.dtNone')" />
                    <el-option v-for="c in data.drawthing_configs" :key="c.id" :value="c.id" :label="c.name" />
                  </el-select>
                </el-form-item>
                <el-form-item v-if="!cfgNovel" :label="I18N.t('mc.scoreMode')">
                  <el-select v-model="cfg.score_mode" style="width: 100%">
                    <el-option value="image" :label="I18N.t('mc.scoreModeImage')" />
                    <el-option value="prompt" :label="I18N.t('mc.scoreModePrompt')" />
                  </el-select>
                </el-form-item>
              <el-form-item v-if="cfg.dt && !cfgNovel" :label="I18N.t('cfg.maxSide')">
                <el-select v-model="cfg.side" style="width: 220px;">
                  <el-option :value="0" :label="I18N.t('cfg.maxSideNoneOpt')" />
                  <el-option :value="512" label="512" />
                  <el-option :value="768" label="768" />
                  <el-option :value="1024" label="1024" />
                  <el-option :value="1536" label="1536" />
                  <el-option :value="2048" label="2048" />
                  <el-option :value="3072" label="3072" />
                  <el-option :value="4096" label="4096 (4K)" />
                </el-select>
                <div class="hint">{{ I18N.t('cfg.maxSideHint') }}</div>
              </el-form-item>
            </el-tab-pane>
              <el-tab-pane v-if="!cfgNovel" :label="I18N.t('mc.tabImage')" name="image" :disabled="!cfg.dt">
                <el-form-item v-if="cfg.dt" :label="I18N.t('mc.dtModelImage')">
                  <el-select v-model="cfg.mi" filterable allow-create clearable style="width: 100%"
                             :placeholder="I18N.t('cf.dtModelPh')">
                    <el-option :value="''" :label="I18N.t('cf.dtModelFollow')" />
                    <el-option :value="MODEL_NONE" :label="I18N.t('cf.dtModelOff')" />
                    <el-option v-for="m in imgChoices" :key="m.file" :value="m.file" :label="m.label" />
                  </el-select>
                  <el-checkbox v-model="cfg.ref_i" style="margin-top:4px;">{{ I18N.t('cfg.refImage') }}</el-checkbox>
                </el-form-item>
                <work-loras v-if="cfg.dt" v-model="cfg.loras_i" :config-id="cfg.dt" :label="I18N.t('cfg.genLorasImage')" />
                <el-form-item v-if="cfg.dt" :label="I18N.t('cfg.maxStepsImage')">
                  <el-input-number v-model="cfg.steps_i" :min="0" :max="200" :step="1" controls-position="right" style="width: 110px;" />
                  <div class="hint">{{ I18N.t('cfg.maxStepsHint') }}</div>
                </el-form-item>
            </el-tab-pane>
              <el-tab-pane v-if="!cfgNovel" :label="I18N.t('mc.tabVideo')" name="video" :disabled="!cfg.dt">
                <el-form-item v-if="cfg.dt" :label="I18N.t('mc.dtModelVideo')">
                  <el-select v-model="cfg.mv" filterable allow-create clearable style="width: 100%"
                             :placeholder="I18N.t('cf.dtModelPh')">
                    <el-option :value="''" :label="I18N.t('cf.dtModelFollow')" />
                    <el-option :value="MODEL_NONE" :label="I18N.t('cf.dtModelOff')" />
                    <el-option v-for="m in vidChoices" :key="m.file" :value="m.file" :label="m.label" />
                  </el-select>
                  <el-checkbox v-model="cfg.ref_v" style="margin-top:4px;">{{ I18N.t('cfg.refVideo') }}</el-checkbox>
                </el-form-item>
                <work-loras v-if="cfg.dt" v-model="cfg.loras_v" :config-id="cfg.dt" :label="I18N.t('cfg.genLorasVideo')" />
                <el-form-item v-if="cfg.dt" :label="I18N.t('cfg.maxStepsVideo')">
                  <el-input-number v-model="cfg.steps_v" :min="0" :max="200" :step="1" controls-position="right" style="width: 110px;" />
                  <div class="hint">{{ I18N.t('cfg.maxStepsHintVideo') }}</div>
                </el-form-item>
              <el-form-item v-if="cfg.dt" :label="I18N.t('cfg.maxSeconds')">
                <el-input-number v-model="cfg.seconds" :min="0" :max="10" :step="1" controls-position="right" style="width: 110px;" />
                <div class="hint">{{ I18N.t('cfg.maxSecondsHint') }}</div>
              </el-form-item>
            </el-tab-pane>
          </el-tabs>
        </el-form>
        <template #footer>
          <el-button @click="cfgDlg = false">{{ I18N.t('common.cancel') }}</el-button>
          <el-button type="primary" :loading="cfgBusy" @click="saveCfg">{{ I18N.t('common.save') }}</el-button>
        </template>
      </el-dialog>

      <el-dialog v-model="sessDlg" :title="I18N.t('mw.dlgSess')" width="440px">
        <el-input v-model="sessTitle" :placeholder="I18N.t('mw.sessTitlePh')" maxlength="200" />
        <template #footer>
          <el-button @click="sessDlg = false">{{ I18N.t('common.cancel') }}</el-button>
          <el-button type="primary" @click="createSess">{{ I18N.t('common.create') }}</el-button>
        </template>
      </el-dialog>

      <el-dialog v-model="renameDlg" :title="I18N.t('mw.dlgRename')" width="440px">
        <el-input v-model="renameTitle" maxlength="200" />
        <template #footer>
          <el-button @click="renameDlg = false">{{ I18N.t('common.cancel') }}</el-button>
          <el-button type="primary" @click="doRename">{{ I18N.t('common.save') }}</el-button>
        </template>
      </el-dialog>

      <el-image-viewer v-if="lb.show" :url-list="lb.list" :initial-index="lb.idx"
                       :hide-on-click-modal="true" @close="lb.show = false" />
    </div>
    <div v-else class="page loading"><el-skeleton :rows="8" animated /></div>
  `,
  setup(props) {
    const data = ref(null);
    const msgs = ref([]);
    const hasSession = ref(false);
    const tab = ref('chat');  // 作品详情页 tab：对话（默认）/ 作品 / 设置

    // 侧栏折叠（按作品记忆）
    const sideHidden = ref(false);
    const sideKey = computed(() => 'mc_side_' + props.id);
    function setSide(hidden) {
      sideHidden.value = hidden;
      try { localStorage.setItem(sideKey.value, hidden ? '1' : '0'); } catch (e) {}
    }

    // 会话操作（增删改 + 路由跳转）
    const sessDlg = ref(false);
    const sessTitle = ref('');
    function openSess() {
      sessTitle.value = '';
      sessDlg.value = true;
    }
    const renameDlg = ref(false);
    const renameTitle = ref('');
    const renameTarget = ref(null);

    // 作品选项（设置在「设置」tab 内，作用于全部会话）
    const cfgBusy = ref(false);
    const cfgDlg = ref(false);
    const cfgTab = ref('general');
    // 「不启用」= 明确不出图 / 不出视频（区别于空串的「跟随配置默认」）
    const MODEL_NONE = '__none__';
    const cfg = reactive({ loras_i: null, loras_v: null, title: '', llm: '', wkind: 'visual', dt: '', mi: '', mv: '', ref_i: false, ref_v: false, steps_i: 0, steps_v: 0, side: 0, seconds: 0, score_mode: 'image', auto_score: false });
    const cfgNovel = computed(() => cfg.wkind === 'novel');
    function openCfg() { syncCfg(); cfgTab.value = 'general'; cfgDlg.value = true; }  // 作品选项弹框：打开前同步当前值
    // 功能级模型：按所选 DrawThings 配置的端点拉取 app 已下载模型（图像 / 视频分开列）
    const dtModels = ref([]);
    const imgChoices = computed(() => dtModels.value
      .filter(m => m.file && !m.video)
      .map(m => ({ file: m.file, label: m.file + (m.name ? ' · ' + m.name : '') })));
    const vidChoices = computed(() => dtModels.value
      .filter(m => m.file && m.video)
      .map(m => ({ file: m.file, label: m.file + (m.name ? ' · ' + m.name : '') })));
    async function fetchModels() {
      const c = (data.value && data.value.drawthing_configs || []).find(x => x.id === cfg.dt);
      if (!c || !c.base_url) { dtModels.value = []; return; }
      try {
        const r = await API.get('/api/dt-models?base_url=' + encodeURIComponent(c.base_url));
        dtModels.value = r.models || [];
      } catch (e) {
        dtModels.value = [];  // app 未开 gRPC 不阻塞：可手动输入模型文件名
      }
    }
    // 同步 DrawThings 配置相关字段（作品级未显式选模型时预填配置里的；参考图开关：作品显式值优先，否则跟随配置）
    function syncDtFields() {
      const w = data.value.work;
      const c = (data.value.drawthing_configs || []).find(x => x.id === cfg.dt);
      cfg.mi = w.dt_model_image || (c ? (c.model_image || '') : '');
      cfg.mv = w.dt_model_video || (c ? (c.model_video || '') : '');
      cfg.ref_i = (w.dt_ref_image === '1') || (w.dt_ref_image === '' && !!c && !!c.ref_image);
      cfg.ref_v = (w.dt_ref_video === '1') || (w.dt_ref_video === '' && !!c && !!c.ref_video);
      cfg.steps_i = w.dt_max_steps_image || 0;
      cfg.steps_v = w.dt_max_steps_video || 0;
      cfg.side = w.dt_max_side || 0;
      cfg.seconds = w.dt_max_seconds || 0;
      fetchModels();
    }
    function syncCfg() {
      const w = data.value.work;
      cfg.loras_i = w.dt_loras_image == null ? null : w.dt_loras_image.map(x => ({ ...x }));
      cfg.loras_v = w.dt_loras_video == null ? null : w.dt_loras_video.map(x => ({ ...x }));
      cfg.title = w.title;
      cfg.llm = w.llm_config_id;
      cfg.wkind = w.work_kind || 'visual';
      cfg.dt = w.drawthings_config_id || '';
      cfg.score_mode = w.score_mode || 'image';
      cfg.auto_score = !!w.auto_score;
      syncDtFields();
    }
    watch(() => cfg.dt, value => {
      if (!value && cfgTab.value !== 'general') cfgTab.value = 'general';
      syncDtFields();
    });
    watch(cfgNovel, v => { if (v) cfgTab.value = 'general'; });  // 切到小说回通用 tab（图像/视频 tab 已隐藏）

    // 图片放大（灯箱）：子组件 emit('preview', list, idx)
    const lb = reactive({ show: false, list: [], idx: 0 });
    function openLb(list, idx) {
      const arr = Array.isArray(list) ? list.filter(Boolean) : (list ? [list] : []);
      if (!arr.length) return;              // 无有效地址：不打开（避免空灯箱遮住界面）
      lb.list = arr;
      lb.idx = Math.min(Math.max(intOf(idx), 0), arr.length - 1);
      lb.show = true;
    }
    function intOf(v) { const n = parseInt(v, 10); return Number.isFinite(n) ? n : 0; }

    // 小说作品：纯文字创作（无 DrawThings / 媒体画廊），作品 tab 改为文本导出面板
    const isNovel = computed(() => !!data.value && data.value.work.work_kind === 'novel');
    const txtBusy = ref(false);
    async function exportTxt() {
      txtBusy.value = true;
      try {
        await API.download(`/api/micro/${props.id}/text/export`);
        API.notify(I18N.t('app.title'), I18N.t('p.exportDone'));
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      } finally {
        txtBusy.value = false;
      }
    }

    // 持久化消息 -> 有序内容块（旧数据无 parts：文本在前、媒体在后，保持可读）
    function normalizeMsg(m) {
      if (m.role !== 'assistant') return m;
      let blocks = [];
      if (Array.isArray(m.parts) && m.parts.length) {
        blocks = m.parts;
      } else {
        if (m.content) blocks.push({ type: 'text', text: m.content });
        if (m.media_url) blocks.push({ type: 'media', url: m.media_url, prompt: m.prompt || '' });
      }
      return Object.assign({}, m, { blocks });
    }

    // 头部类型标签：小说 / 生成 / 纯对话，文案与颜色同源推导（不再比对翻译文本）
    const workTag = computed(() => {
      const w = data.value && data.value.work;
      if (!w) return { label: '', type: 'info' };
      if (w.work_kind === 'novel') return { label: I18N.t('mw.tagNovel'), type: 'warning' };
      return w.dt_name ? { label: I18N.t('mw.tagGen'), type: 'primary' } : { label: I18N.t('mw.tagChat'), type: 'info' };
    });

    async function load() {
      try {
        if (props.sid) {
          data.value = await API.get(`/api/micro/${props.id}/${props.sid}`);
          msgs.value = (data.value.messages || []).map(normalizeMsg);
          hasSession.value = true;
          syncCfg();
        } else {
          data.value = await API.get(`/api/micro/${props.id}`);
          msgs.value = [];
          hasSession.value = false;
          syncCfg();
          if (data.value.sessions.length) {
            router.replace(`/micro/${props.id}/${data.value.sessions[0].id}`);
            return;
          }
        }
        try { sideHidden.value = localStorage.getItem(sideKey.value) === '1'; } catch (e) {}
      } catch (e) {
        if (e.status === 404) router.replace('/micro');
        ElementPlus.ElMessage.error(e.message);
      }
    }

    function pick(sid) {
      if (sid === props.sid) return;
      router.push(`/micro/${props.id}/${sid}`);
    }

    async function createSess() {
      try {
        const r = await API.post(`/api/micro/${props.id}/sessions`, { title: sessTitle.value });
        sessDlg.value = false;
        sessTitle.value = '';
        router.push(`/micro/${props.id}/${r.id}`);
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }

    function askRename(s) {
      renameTarget.value = s;
      renameTitle.value = s.title;
      renameDlg.value = true;
    }
    async function doRename() {
      try {
        await API.post(`/api/micro/${props.id}/${renameTarget.value.id}/rename`, { title: renameTitle.value });
        renameDlg.value = false;
        ElementPlus.ElMessage.success(I18N.t('mw.renamed'));
        load();
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }
    async function delSess(s) {
      try {
        await API.post(`/api/micro/${props.id}/${s.id}/delete`);
        ElementPlus.ElMessage.success(I18N.t('mw.sessDeleted'));
        if (s.id === props.sid) {
          const rest = data.value.sessions.filter(x => x.id !== s.id);
          if (rest.length) router.replace(`/micro/${props.id}/${rest[0].id}`);
          else load();
        } else {
          load();
        }
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }

    async function saveCfg() {
      cfgBusy.value = true;
      try {
        await API.post(`/api/micro/${props.id}/settings`, {
          title: cfg.title, llm_config_id: cfg.llm,
          work_kind: cfg.wkind,
          drawthings_config_id: cfg.dt,
          dt_model_image: cfg.mi, dt_model_video: cfg.mv,
          dt_loras_image: cfg.loras_i, dt_loras_video: cfg.loras_v,
          dt_ref_image: cfg.ref_i ? 1 : 0, dt_ref_video: cfg.ref_v ? 1 : 0,
          dt_max_steps_image: cfg.steps_i,
          dt_max_steps_video: cfg.steps_v,
          dt_max_side: cfg.side,
          dt_max_seconds: cfg.seconds,
          score_mode: cfg.score_mode,
          auto_score: cfg.auto_score ? 1 : 0,
        });
        ElementPlus.ElMessage.success(I18N.t('mw.cfgSaved'));
        cfgDlg.value = false;
        load();
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      } finally {
        cfgBusy.value = false;
      }
    }

    // 切换作品 / 会话：重新加载数据（消息流由 micro-chat 自身在 sid 变化时重置）
    watch(() => [props.id, props.sid], () => {
      lb.show = false;  // 切换后关闭灯箱，避免残留遮罩盖住新会话
      load();
    });
    function onReconnect() { load(); }
    onMounted(() => { load(); window.addEventListener('dsh:reconnected', onReconnect); });
    onBeforeUnmount(() => window.removeEventListener('dsh:reconnected', onReconnect));

    return {
      data, msgs, hasSession, sideHidden, setSide, tab,
      sessDlg, sessTitle, createSess, renameDlg, renameTitle, askRename, doRename, delSess,
      cfgBusy, cfgDlg, cfgTab, openCfg, cfg, imgChoices, vidChoices, saveCfg, MODEL_NONE,
      lb, openLb, workTag, cfgNovel, isNovel, txtBusy, exportTxt,
      router, pick, openSess, load,
    };
  },
};
