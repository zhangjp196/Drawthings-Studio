// 微创作作品列表：卡片网格（含作品集预览缩略图）+ 筛选（关键词/类型/排序/每页条数）+ 分页 + 新建弹框 + 删除
window.Views = window.Views || {};
Views.micro = {
  components: { WorkLoras: Views.workLoras },
  template: `
    <div class="page">
      <div class="page-head">
        <div class="titles">
          <h1 class="page-title">{{ I18N.t('mc.title') }}</h1>
          <p class="page-sub">{{ I18N.t('mc.total', total) }} · {{ I18N.t('mc.subtitle') }}</p>
        </div>
        <div class="page-actions">
          <el-button type="primary" @click="openNew">{{ I18N.t('mc.new') }}</el-button>
        </div>
      </div>

      <div class="toolbar">
          <el-input v-model="flt.q" :placeholder="I18N.t('mc.fQPh')" clearable style="width: 220px"
                    @input="onSearch" @keyup.enter="apply" @clear="apply" />
          <el-select v-model="flt.kind" :placeholder="I18N.t('mc.type')" clearable style="width: 140px" @change="apply">
            <el-option :label="I18N.t('mc.typeAll')" value="" />
            <el-option :label="I18N.t('mc.typeGen')" value="gen" />
            <el-option :label="I18N.t('mc.typeChat')" value="chat" />
            <el-option :label="I18N.t('mc.typeNovel')" value="novel" />
          </el-select>
          <el-select v-model="flt.sort" style="width: 150px" @change="apply">
            <el-option :label="I18N.t('mc.sortNew')" value="desc" />
            <el-option :label="I18N.t('mc.sortOld')" value="asc" />
          </el-select>
          <el-select v-model="flt.size" style="width: 120px" @change="apply">
            <el-option v-for="n in [10, 20, 50]" :key="n" :label="I18N.t('mc.perPage', n)" :value="n" />
          </el-select>
          <el-button @click="reset">{{ I18N.t('mc.reset') }}</el-button>
      </div>

      <div class="works-grid" v-if="works.length">
        <div class="work-card" v-for="w in works" :key="w.id" @click="enter(w)">
          <div class="cover" style="display: flex; gap: 6px; padding: 8px; justify-content: center;">
            <template v-if="w.media_preview && w.media_preview.length">
              <template v-for="(u, i) in w.media_preview.slice(0, 3)" :key="'pv' + i">
                <span style="flex: 1; min-width: 0;">
                  <video v-if="isMediaVideo(u)" :src="u" preload="metadata" muted style="width: 100%; height: 100%; object-fit: cover;"></video>
                  <img v-else :src="u" loading="lazy" decoding="async" alt="" style="width: 100%; height: 100%; object-fit: cover;">
                </span>
              </template>
            </template>
            <ds-icon v-else name="sparkle" />
          </div>
          <div class="body">
            <div class="row">
              <el-tag v-if="w.work_kind === 'novel'" size="small" type="warning" effect="dark">{{ I18N.t('mc.tagNovel') }}</el-tag>
              <el-tag v-else-if="w.drawthings_config_id" size="small" type="primary" effect="dark">{{ I18N.t('mc.tagGen') }}</el-tag>
              <el-tag v-else size="small" type="info" effect="dark">{{ I18N.t('mc.tagChat') }}</el-tag>
            </div>
            <div class="name truncate" :title="w.title">{{ w.title || I18N.t('common.unnamed') }}</div>
            <div class="meta">{{ I18N.t('mc.sessions', w.session_count) }} · {{ (w.updated_at || '').slice(0, 10) }}</div>
            <div class="actions" @click.stop>
              <el-button size="small" type="primary" plain @click="enter(w)">{{ I18N.t('mc.enter') }}</el-button>
              <el-popconfirm :title="I18N.t('mc.delConfirm')" @confirm="del(w)">
                <template #reference><el-button size="small" type="danger" plain>{{ I18N.t('proj.delete') }}</el-button></template>
              </el-popconfirm>
            </div>
          </div>
        </div>
      </div>
      <el-empty v-else :description="I18N.t('mc.empty')" />

      <el-pagination v-if="totalPages > 1" class="row" background layout="prev, pager, next"
                     :total="total" :page-size="flt.size" :current-page="page" @current-change="p => { page = p; load(); }" />

      <el-dialog class="ds-tabbed-dialog" v-model="dlg" :title="I18N.t('mc.dlg')" width="540px">
        <el-form label-position="top">
          <el-tabs v-model="newTab">
            <el-tab-pane :label="I18N.t('mc.tabGeneral')" name="general">
                <el-form-item :label="I18N.t('mc.fTitle')" required>
                  <el-input v-model="f.title" maxlength="200" :placeholder="I18N.t('mc.fTitlePh')" />
                </el-form-item>
                <el-form-item :label="I18N.t('mc.kind')">
                  <el-select v-model="f.wkind" style="width: 100%">
                    <el-option :label="I18N.t('mc.kindVisual')" value="visual" />
                    <el-option :label="I18N.t('mc.kindNovel')" value="novel" />
                  </el-select>
                  <div class="hint" v-if="isNovel">{{ I18N.t('mc.kindNovelHint') }}</div>
                </el-form-item>
                <el-form-item :label="I18N.t('mc.llm')" required>
                  <el-select v-model="f.llm" :placeholder="I18N.t('mc.llmPh')" style="width: 100%">
                    <el-option v-for="c in llms" :key="c.id" :value="c.id"
                               :label="c.name + '（' + c.model + '）'" />
                    <el-option v-if="!llms.length" value="" :label="I18N.t('mc.llmNone')" />
                  </el-select>
                </el-form-item>
                <el-form-item v-if="!isNovel" :label="I18N.t('mc.dt')">
                  <el-select v-model="f.dt" clearable style="width: 100%">
                    <el-option value="" :label="I18N.t('mc.dtNone')" />
                    <el-option v-for="c in dts" :key="c.id" :value="c.id" :label="c.name" />
                  </el-select>
                </el-form-item>
              <el-form-item v-if="f.dt" :label="I18N.t('cfg.maxSide')">
                <el-select v-model="f.side" style="width: 220px;">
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
            <el-tab-pane v-if="!isNovel" :label="I18N.t('mc.tabImage')" name="image" :disabled="!f.dt">
                <el-form-item v-if="f.dt" :label="I18N.t('mc.dtModelImage')">
                  <el-select v-model="f.mi" filterable allow-create clearable style="width: 100%"
                             :placeholder="I18N.t('cf.dtModelPh')">
                    <el-option :value="''" :label="I18N.t('cf.dtModelFollow')" />
                    <el-option :value="MODEL_NONE" :label="I18N.t('cf.dtModelOff')" />
                    <el-option v-for="m in imgChoices" :key="m.file" :value="m.file" :label="m.label" />
                  </el-select>
                  <el-checkbox v-model="f.ref_i" style="margin-top:4px;">{{ I18N.t('cfg.refImage') }}</el-checkbox>
                </el-form-item>
                <work-loras v-if="f.dt" v-model="f.loras_i" :config-id="f.dt" :label="I18N.t('cfg.genLorasImage')" />
                <el-form-item v-if="f.dt" :label="I18N.t('cfg.maxStepsImage')">
                  <el-input-number v-model="f.steps_i" :min="0" :max="200" :step="1" controls-position="right" style="width: 110px;" />
                  <div class="hint">{{ I18N.t('cfg.maxStepsHint') }}</div>
                </el-form-item>
            </el-tab-pane>
            <el-tab-pane v-if="!isNovel" :label="I18N.t('mc.tabVideo')" name="video" :disabled="!f.dt">
                <el-form-item v-if="f.dt" :label="I18N.t('mc.dtModelVideo')">
                  <el-select v-model="f.mv" filterable allow-create clearable style="width: 100%"
                             :placeholder="I18N.t('cf.dtModelPh')">
                    <el-option :value="''" :label="I18N.t('cf.dtModelFollow')" />
                    <el-option :value="MODEL_NONE" :label="I18N.t('cf.dtModelOff')" />
                    <el-option v-for="m in vidChoices" :key="m.file" :value="m.file" :label="m.label" />
                  </el-select>
                  <el-checkbox v-model="f.ref_v" style="margin-top:4px;">{{ I18N.t('cfg.refVideo') }}</el-checkbox>
                </el-form-item>
                <work-loras v-if="f.dt" v-model="f.loras_v" :config-id="f.dt" :label="I18N.t('cfg.genLorasVideo')" />
                <el-form-item v-if="f.dt" :label="I18N.t('cfg.maxStepsVideo')">
                  <el-input-number v-model="f.steps_v" :min="0" :max="200" :step="1" controls-position="right" style="width: 110px;" />
                  <div class="hint">{{ I18N.t('cfg.maxStepsHintVideo') }}</div>
                </el-form-item>
              <el-form-item v-if="f.dt" :label="I18N.t('cfg.maxSeconds')">
                <el-input-number v-model="f.seconds" :min="0" :max="10" :step="1" controls-position="right" style="width: 110px;" />
                <div class="hint">{{ I18N.t('cfg.maxSecondsHint') }}</div>
              </el-form-item>

            </el-tab-pane>
          </el-tabs>
        </el-form>
        <template #footer>
          <el-button @click="dlg = false">{{ I18N.t('common.cancel') }}</el-button>
          <el-button type="primary" :loading="saving" @click="create">{{ I18N.t('common.create') }}</el-button>
        </template>
      </el-dialog>
    </div>
  `,
  setup() {
    const works = ref([]);
    const llms = ref([]);
    const dts = ref([]);
    const total = ref(0);
    const totalPages = ref(1);
    const page = ref(1);
    const flt = reactive({ q: '', kind: '', sort: 'desc', size: 10 });
    const dlg = ref(false);
    const newTab = ref('general');
    const saving = ref(false);
    // 「不启用」= 明确不出图 / 不出视频（区别于空串的「跟随配置默认」）
    const MODEL_NONE = '__none__';
    const f = reactive({ loras_i: [], loras_v: [], title: '', llm: '', wkind: 'visual', dt: '', mi: '', mv: '', ref_i: false, ref_v: false, steps_i: 0, steps_v: 0, side: 0, seconds: 0 });
    const isNovel = computed(() => f.wkind === 'novel');
    const tab = ref('works');  // 列表页 tab：作品集（默认）；预留后续扩展

    // 功能级模型：按所选 DrawThings 配置的端点拉取 app 已下载模型（图像 / 视频分开列）
    const dtModels = ref([]);
    const imgChoices = computed(() => dtModels.value
      .filter(m => m.file && !m.video)
      .map(m => ({ file: m.file, label: m.file + (m.name ? ' · ' + m.name : '') })));
    const vidChoices = computed(() => dtModels.value
      .filter(m => m.file && m.video)
      .map(m => ({ file: m.file, label: m.file + (m.name ? ' · ' + m.name : '') })));
    async function fetchModels() {
      const c = dts.value.find(x => x.id === f.dt);
      if (!c || !c.base_url) { dtModels.value = []; return; }
      try {
        const data = await API.get('/api/dt-models?base_url=' + encodeURIComponent(c.base_url));
        dtModels.value = data.models || [];
      } catch (e) {
        dtModels.value = [];  // app 未开 gRPC 不阻塞表单：可手动输入模型文件名
      }
    }
    watch(() => f.dt, (id) => {
      if (!id && newTab.value !== 'general') newTab.value = 'general';  // 无 DrawThings 时图像/视频页不可用
      f.mi = ''; f.mv = ''; f.ref_i = false; f.ref_v = false; f.steps_i = 0; f.steps_v = 0; f.side = 0; f.seconds = 0;
      const c = dts.value.find(x => x.id === id);
      if (!c) return;
      // 预填配置里的模型 / 参考图开关（功能级可覆盖）；配置未设则保持空/不勾选
      f.mi = c.model_image || '';
      f.mv = c.model_video || '';
      f.ref_i = !!c.ref_image;
      f.ref_v = !!c.ref_video;
      fetchModels();
    });
    watch(isNovel, v => { if (v) newTab.value = 'general'; });  // 切到小说回通用 tab（图像/视频 tab 已隐藏）

    async function load() {
      try {
        const data = await API.get('/api/micro?' + new URLSearchParams({
          page: page.value, size: flt.size, q: flt.q, kind: flt.kind, sort: flt.sort,
        }));
        works.value = data.works;
        llms.value = data.llm_configs;
        dts.value = data.drawthing_configs;
        total.value = data.total;
        totalPages.value = data.total_pages;
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }
    function apply() { page.value = 1; load(); }
    const onSearch = debounce(apply, 350);
    function reset() {
      Object.assign(flt, { q: '', kind: '', sort: 'desc', size: 10 });
      page.value = 1;
      load();
    }

    async function openNew() {
      newTab.value = 'general';
      // 全部字段重置（含数值项）：steps_i / steps_v / side / seconds 必须在列，
      // 否则上一个作品的数值会残留、且静默带进下一个作品
      Object.assign(f, { loras_i: [], loras_v: [], title: '', llm: '', wkind: 'visual', dt: '', mi: '', mv: '', ref_i: false, ref_v: false,
                         steps_i: 0, steps_v: 0, side: 0, seconds: 0 });
      dlg.value = true;
      // 基础配置里的默认配置 → 预填（仅当对应配置仍存在时）
      try {
        const s = await API.get('/api/settings');
        if (s.default_llm_config_id && llms.value.some(c => c.id === s.default_llm_config_id)) {
          f.llm = s.default_llm_config_id;
        }
        if (s.default_dt_config_id && dts.value.some(c => c.id === s.default_dt_config_id)) {
          f.dt = s.default_dt_config_id;
        }
      } catch (e) { /* 无默认配置则保持手选 */ }
    }

    async function create() {
      if (!f.title.trim()) { newTab.value = 'general'; ElementPlus.ElMessage.warning(I18N.t('mc.titleRequired')); return; }
      if (!f.llm) { newTab.value = 'general'; ElementPlus.ElMessage.warning(I18N.t('mc.llmRequired')); return; }
      saving.value = true;
      try {
        const data = await API.post('/api/micro', {
          title: f.title, llm_config_id: f.llm,
          work_kind: f.wkind,
          drawthings_config_id: isNovel.value ? '' : f.dt,
          dt_model_image: f.mi, dt_model_video: f.mv,
          dt_loras_image: f.loras_i, dt_loras_video: f.loras_v,
          dt_ref_image: f.ref_i ? 1 : 0, dt_ref_video: f.ref_v ? 1 : 0,
          dt_max_steps_image: f.steps_i,
          dt_max_steps_video: f.steps_v,
          dt_max_side: f.side,
          dt_max_seconds: f.seconds,
        });
        dlg.value = false;
        router.push('/micro/' + data.id);
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      } finally {
        saving.value = false;
      }
    }

    function enter(w) { router.push('/micro/' + w.id); }
    // 按文件扩展名判断视频（媒体落盘时按实际内容定扩展名；URL 可能带 ?v= 缓存参数）
    function isMediaVideo(url) { return /\.(mp4|mov|webm|gif)(\?|$)/i.test(url || ''); }

    async function del(w) {
      try {
        await API.post('/api/micro/' + w.id + '/delete');
        ElementPlus.ElMessage.success(I18N.t('mc.deleted'));
        if (works.value.length === 1 && page.value > 1) page.value--;
        load();
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }

    onMounted(load);
    return {
      works, llms, dts, total, totalPages, page, flt, dlg, newTab, saving, f, isNovel, tab, imgChoices, vidChoices, MODEL_NONE,
      load, apply, onSearch, reset, openNew, create, enter, isMediaVideo, del,
    };
  },
};
