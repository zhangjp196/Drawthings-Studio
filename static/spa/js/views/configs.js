// 配置管理：基础配置 / LLM / DrawThings 三个分区（无 tab，同页展示）
// - 基础配置：语言、主题（本地偏好）+ 新建创作默认 LLM / DrawThings（存后端 /api/settings）
// - LLM 最多 3 个、DrawThings 最多 3 个（后端强制，前端达上限禁用「新建」）；卡片支持编辑/删除（引用检查在后端）
// - 新建/编辑弹框（动态字段，类型由所在分区决定，不再可选）
window.Views = window.Views || {};
Views.configs = {
  components: { ConfigFlow: Views.configFlow },
  template: `
    <div class="page cfg-page">
      <div class="ds-page-head">
        <div>
          <h1>{{ I18N.t('cfg.title') }}</h1>
        </div>
      </div>
      <div class="cfg-layout">
        <aside class="cfg-side">
          <button v-for="s in sections" :key="s.id" type="button" class="cfg-side-item"
                  :class="{ active: activeSec === s.id }" @click="scrollSection(s.id)">
            <span class="cfg-side-ico"><ds-icon v-if="s.icon" :name="s.icon" /><template v-else>{{ s.ico }}</template></span>
            <span class="cfg-side-txt"><b>{{ I18N.t(s.label) }}</b></span>
          </button>
        </aside>
        <div class="cfg-main">
      <config-flow :llms="llmItems" :dts="dtItems" :statuses="dtStatus" @edit="openFlowEdit" />

      <section class="cfg-sec" id="sec-basic">
        <div class="cfg-sec-head">
          <div class="cfg-sec-title">
            <span class="cfg-ico cfg-ico-basic"><ds-icon name="settings" /></span>
            <h3>{{ I18N.t('cfg.secBasic') }}</h3>
          </div>
        </div>
        <div class="cfg-sec-body">
          <el-form label-position="top">
            <el-row :gutter="16">
              <el-col :xs="24" :md="12">
                <el-form-item :label="I18N.t('cfg.lang')">
                  <el-radio-group v-model="lang" @change="setLang">
                    <el-radio-button value="zh">中文</el-radio-button>
                    <el-radio-button value="en">English</el-radio-button>
                  </el-radio-group>
                </el-form-item>
              </el-col>
              <el-col :xs="24" :md="12">
                <el-form-item :label="I18N.t('cfg.themeOpt')">
                  <el-radio-group v-model="theme" @change="setTheme">
                    <el-radio-button value="light"><ds-icon name="sun" /> {{ I18N.t('theme.light') }}</el-radio-button>
                    <el-radio-button value="system"><ds-icon name="system" /> {{ I18N.t('theme.system') }}</el-radio-button>
                    <el-radio-button value="dark"><ds-icon name="moon" /> {{ I18N.t('theme.dark') }}</el-radio-button>
                  </el-radio-group>
                </el-form-item>
              </el-col>
            </el-row>
            <el-row :gutter="16">
              <el-col :xs="24" :md="12">
                <el-form-item :label="I18N.t('cfg.defLlm')">
                  <el-select v-model="s.default_llm_config_id" clearable style="width: 100%" :placeholder="I18N.t('cfg.defNone')">
                    <el-option v-for="c in llmItems" :key="c.id" :value="c.id"
                               :label="c.name + '（' + c.model + '）'" />
                  </el-select>
                </el-form-item>
              </el-col>
              <el-col :xs="24" :md="12">
                <el-form-item :label="I18N.t('cfg.defDt')">
                  <el-select v-model="s.default_dt_config_id" clearable style="width: 100%" :placeholder="I18N.t('cfg.defNone')">
                    <el-option v-for="c in dtItems" :key="c.id" :value="c.id" :label="c.name" />
                  </el-select>
                </el-form-item>
              </el-col>
            </el-row>
            <div class="actions">
              <el-button type="primary" :loading="savingBasic" @click="saveBasic">{{ I18N.t('common.save') }}</el-button>
            </div>
          </el-form>
        </div>
      </section>


      <section class="cfg-sec" id="sec-llm">
        <div class="cfg-sec-head">
          <div class="cfg-sec-title">
            <span class="cfg-ico cfg-ico-llm">LLM</span>
            <h3>{{ I18N.t('cfg.secLlm') }}</h3>
            <span class="cfg-quota" :class="{ full: llmCount >= llmMax }">{{ llmCount }}/{{ llmMax }}</span>
          </div>
          <el-button size="small" type="primary" :disabled="llmCount >= llmMax"
                     :title="llmCount >= llmMax ? I18N.t('cfg.full', llmMax) : ''"
                     @click="openNew('llm')">{{ I18N.t('cfg.new') }}</el-button>
        </div>
        <div class="cfg-sec-body">
          <div class="cfg-grid" v-if="llmItems.length">
            <div class="cfg-card" v-for="row in llmItems" :key="row.id">
              <div class="wc-top"><span class="cfg-name">{{ row.name }}</span></div>
              <div class="cfg-meta muted">
                {{ I18N.t('cfg.modelName', row.model) }} ·
                <span class="cfg-vision" :class="row.supports_vision === 'yes' ? 'on' : 'off'">{{ row.supports_vision === 'yes' ? I18N.t('cfg.visionOn') : I18N.t('cfg.visionOff') }}</span><template v-if="row.thinking && row.thinking !== 'default'"> · {{ row.thinking === 'yes' ? I18N.t('cfg.thinkingYes') : I18N.t('cfg.thinkingNo') }}</template>
              </div>
              <div class="cfg-url" :title="row.base_url">{{ row.base_url }}</div>
              <div class="wc-meta muted">{{ I18N.t('cfg.created', fmt(row.created_at)) }}</div>
              <div class="wc-actions">
                <el-button size="small" @click="openEdit('llm', row)">{{ I18N.t('cfg.edit') }}</el-button>
                <el-popconfirm :title="I18N.t('cfg.delConfirm')" @confirm="del('llm', row)">
                  <template #reference><el-button size="small" type="danger" plain>{{ I18N.t('proj.delete') }}</el-button></template>
                </el-popconfirm>
              </div>
            </div>
          </div>
          <el-empty v-else :image-size="56" :description="I18N.t('cfg.empty', 'LLM')" />
        </div>
      </section>

      <section class="cfg-sec" id="sec-dt">
        <div class="cfg-sec-head">
          <div class="cfg-sec-title">
            <span class="cfg-ico cfg-ico-dt">DT</span>
            <h3>{{ I18N.t('cfg.secDt') }}</h3>
            <span class="cfg-quota" :class="{ full: dtCount >= dtMax }">{{ dtCount }}/{{ dtMax }}</span>
          </div>
          <div class="cfg-head-actions">
            <el-button size="small" :loading="checkingStatus" @click="checkAllStatus">
              {{ I18N.t('cfg.dtStatusCheck') }}
            </el-button>
            <el-button size="small" type="primary" :disabled="dtCount >= dtMax"
                       :title="dtCount >= dtMax ? I18N.t('cfg.full', dtMax) : ''"
                       @click="openNew('drawthings')">{{ I18N.t('cfg.new') }}</el-button>
          </div>
        </div>
        <div class="cfg-sec-body">
          <div class="cfg-grid" v-if="dtItems.length">
            <div class="cfg-card" v-for="row in dtItems" :key="row.id">
              <div class="wc-top" :title="statusTip(row.id)">
                <span class="cfg-name">{{ row.name }}</span>
                <span class="dt-dot" :class="statusClass(row.id)"></span>
                <span class="cfg-meta muted">{{ statusText(row.id) }}</span>
              </div>
              <div class="cfg-url" :title="row.base_url">{{ row.base_url }}</div>
              <div class="wc-meta muted">{{ I18N.t('cfg.created', fmt(row.created_at)) }}</div>
              <div class="wc-actions">
                <el-button size="small" @click="openEdit('drawthings', row)">{{ I18N.t('cfg.edit') }}</el-button>
                <el-button size="small" :loading="checkingStatus" @click="checkStatusOne(row.id)">
                  {{ I18N.t('cfg.dtStatusCheck') }}
                </el-button>
                <el-popconfirm :title="I18N.t('cfg.delConfirm')" @confirm="del('drawthings', row)">
                  <template #reference><el-button size="small" type="danger" plain>{{ I18N.t('proj.delete') }}</el-button></template>
                </el-popconfirm>
              </div>
            </div>
          </div>
          <el-empty v-else :image-size="56" :description="I18N.t('cfg.empty', 'DrawThings')" />
        </div>
      </section>


      <section class="cfg-sec" id="sec-maint">
        <div class="cfg-sec-head">
          <div class="cfg-sec-title">
            <span class="cfg-ico cfg-ico-basic"><ds-icon name="wrench" /></span>
            {{ I18N.t('mt.title') }}
          </div>
        </div>
        <div class="maint-box">
          <p class="hint">{{ I18N.t('mt.hint') }}</p>
          <div class="actions">
            <el-button plain :loading="mtBusy === 'scan'" @click="scanOrphans">{{ I18N.t('mt.scan') }}</el-button>
            <el-button plain type="danger" :loading="mtBusy === 'purge'" :disabled="!orphanReport"
                       @click="purgeOrphans">{{ I18N.t('mt.purge') }}</el-button>
            <el-button plain :loading="mtBusy === 'backup'" @click="backupDb">{{ I18N.t('mt.backup') }}</el-button>
            <el-button plain :loading="mtBusy === 'exports'" @click="cleanExports">{{ I18N.t('mt.cleanExports') }}</el-button>
          </div>
          <p v-if="orphanReport" class="hint">{{ orphanReport }}</p>
        </div>
      </section>
        </div>
      </div>

      <el-dialog v-model="dlg" :title="editId ? I18N.t('cfg.dlgEdit') : I18N.t('cfg.dlgNew')" class="cfg-dialog" width="760px">
        <el-form label-position="top">
          <el-form-item :label="I18N.t('cfg.name')">
            <el-input v-model="f.name" :placeholder="I18N.t('cfg.namePh')" />
          </el-form-item>
          <el-form-item :label="I18N.t('cfg.url')">
            <el-input v-model="f.base_url" :placeholder="urlPh" />
            <div class="hint">{{ urlHint }}</div>
          </el-form-item>
          <template v-if="f.config_type === 'llm'">
            <el-form-item :label="I18N.t('cfg.key')">
              <el-input v-model="f.api_key" :placeholder="editId ? I18N.t('cfg.keyPhEdit') : I18N.t('cfg.keyPhNew')" />
            </el-form-item>
            <el-form-item :label="I18N.t('cfg.model')">
              <div class="cfg-model-row">
                <el-select v-model="f.model" filterable allow-create clearable :loading="loadingModels"
                           :placeholder="I18N.t('cfg.modelPh')" style="flex: 1;">
                  <el-option v-for="m in modelOpts" :key="m" :value="m" :label="m" />
                </el-select>
                <el-button :loading="loadingModels" @click="fetchModels">{{ I18N.t('cfg.fetchModels') }}</el-button>
              </div>
            </el-form-item>
            <el-form-item :label="I18N.t('cfg.visionLabel')">
              <el-switch v-model="f.supports_vision" />
              <div class="hint">{{ I18N.t('cfg.visionHint') }}</div>
            </el-form-item>
            <el-form-item :label="I18N.t('cfg.thinking')">
              <el-select v-model="f.thinking" style="width: 100%">
                <el-option value="default" :label="I18N.t('cfg.thinkingDefault')" />
                <el-option value="yes" :label="I18N.t('cfg.thinkingYes')" />
                <el-option value="no" :label="I18N.t('cfg.thinkingNo')" />
              </el-select>
              <div class="hint">{{ I18N.t('cfg.thinkingHint') }}</div>
            </el-form-item>
            <el-form-item v-if="f.thinking !== 'default'" :label="I18N.t('cfg.thinkingParam')">
              <el-select v-model="f.thinking_param" style="width: 100%">
                <el-option value="auto" :label="I18N.t('cfg.thinkingParamAuto')" />
                <el-option value="reasoning_effort" :label="I18N.t('cfg.thinkingParamReasoning')" />
                <el-option value="enable_thinking" :label="I18N.t('cfg.thinkingParamEnable')" />
              </el-select>
              <div class="hint">{{ I18N.t('cfg.thinkingParamHint') }}</div>
            </el-form-item>
          </template>
          <template v-if="f.config_type === 'drawthings'">
            <el-form-item v-for="kind in ['image', 'video']" :key="kind" :label="I18N.t(kind === 'image' ? 'cfg.defaultModelImage' : 'cfg.defaultModelVideo')">
              <el-select v-model="f['model_' + kind]" filterable allow-create default-first-option clearable :loading="loadingDtModels" :placeholder="I18N.t('cfg.modelPh')" style="width:100%">
                <el-option v-for="model in dtModelChoices(kind)" :key="model.file" :value="model.file" :label="model.label" />
              </el-select>
            </el-form-item>
            <div class="hint">{{ I18N.t('cfg.defaultModelHint') }}</div>
            <el-button :loading="loadingDtModels" @click="fetchDtModels">{{ I18N.t('cfg.fetchDtModels') }}</el-button>
            <div class="cfg-lora-groups">
            <div v-for="kind in ['image', 'video']" :key="kind" class="cfg-lora-group">
              <el-form-item :label="I18N.t(kind === 'image' ? 'cfg.genLorasImage' : 'cfg.genLorasVideo')">
                <div v-for="(lora, index) in generation[kind].loras" :key="index" class="cfg-lora-row">
                  <el-select v-model="lora.file" filterable allow-create default-first-option :placeholder="I18N.t('cfg.genLoraFile')" :aria-label="I18N.t('cfg.genLoraFile')">
                    <el-option v-for="item in loraChoices" :key="item.file" :value="item.file" :label="item.label" />
                  </el-select>
                  <el-input v-model="lora.weight" :placeholder="I18N.t('cfg.genLoraWeight')" :aria-label="I18N.t('cfg.genLoraWeight')" />
                  <el-button @click="generation[kind].loras.splice(index, 1)">{{ I18N.t('cfg.genRemove') }}</el-button>
                </div>
                <el-button @click="generation[kind].loras.push({ file: '', weight: '1' })">{{ I18N.t('cfg.genAdd') }}</el-button>
                <div class="hint">{{ I18N.t('cfg.genLoraHint') }}</div>
              </el-form-item>
            </div>
            </div>
            <div class="cfg-lora-fetch">
              <el-button :loading="loadingLoras" @click="fetchLoras">{{ I18N.t('cfg.genFetchLoras') }}</el-button>
              <div class="hint">{{ I18N.t('cfg.genLoraFetchHint') }}</div>
            </div>
            <el-collapse v-model="generationAdvanced" class="cfg-advanced">
              <el-collapse-item name="advanced" :title="I18N.t('cfg.genAdvanced')">
                <div class="hint">{{ I18N.t('cfg.genHint') }}</div>
                <div v-for="kind in ['image', 'video']" :key="kind" class="cfg-generation-group">
                <strong class="cfg-generation-title">{{ I18N.t(kind === 'image' ? 'cfg.genImage' : 'cfg.genVideo') }}</strong>
                <div class="cfg-fields-grid">
                <el-form-item :label="I18N.t('cfg.genSeed')">
                  <el-input v-model="generation[kind].seed" :placeholder="I18N.t('cfg.genDefault')" />
                </el-form-item>
                <el-form-item :label="I18N.t('cfg.genGuidance')">
                  <el-input v-model="generation[kind].guidance" :placeholder="I18N.t('cfg.genDefault')" />
                </el-form-item>
                <el-form-item :label="I18N.t('cfg.genStrength')">
                  <el-input v-model="generation[kind].strength" :placeholder="I18N.t('cfg.genDefault')" />
                </el-form-item>
                <el-form-item :label="I18N.t('cfg.genSampler')">
                  <el-input v-model="generation[kind].sampler" :placeholder="I18N.t('cfg.genDefault')" />
                  <div class="hint">{{ I18N.t('cfg.genSamplerHint') }}</div>
                </el-form-item>
                </div>
                <div class="hint cfg-group-hint">{{ I18N.t('cfg.perfHint') }}</div>
                <div class="cfg-fields-grid cfg-perf-grid">
                <el-form-item v-for="field in ['tiled_decoding', 'tiled_diffusion', 'tea_cache']" :key="field" :label="I18N.t('cfg.perf_' + field)">
                  <el-select v-model="generation[kind][field]" style="width:100%">
                    <el-option value="" :label="I18N.t('cfg.perfDefault')" />
                    <el-option value="true" :label="I18N.t('cfg.perfOn')" />
                    <el-option value="false" :label="I18N.t('cfg.perfOff')" />
                  </el-select>
                  <div class="hint">{{ I18N.t('cfg.perf_' + field + '_hint') }}</div>
                </el-form-item>
                <el-form-item v-for="field in ['decoding_tile_width', 'decoding_tile_height', 'decoding_tile_overlap', 'diffusion_tile_width', 'diffusion_tile_height', 'diffusion_tile_overlap']" :key="field" :label="I18N.t('cfg.perf_' + field)">
                  <el-input v-model="generation[kind][field]" :placeholder="I18N.t('cfg.genDefault')" />
                </el-form-item>
                </div>
                <div class="hint cfg-group-hint">{{ I18N.t('cfg.perfTileHint') }}</div>
                </div>
              </el-collapse-item>
            </el-collapse>
            <el-form-item :label="I18N.t('cfg.promptLangImage')">
              <el-select v-model="f.prompt_lang_image" style="width: 100%">
                <el-option value="default" :label="I18N.t('cfg.promptLangDefault')" />
                <el-option value="zh" :label="I18N.t('cfg.promptLangZh')" />
                <el-option value="en" :label="I18N.t('cfg.promptLangEn')" />
              </el-select>
            </el-form-item>
            <el-form-item :label="I18N.t('cfg.promptLangVideo')">
              <el-select v-model="f.prompt_lang_video" style="width: 100%">
                <el-option value="default" :label="I18N.t('cfg.promptLangDefault')" />
                <el-option value="zh" :label="I18N.t('cfg.promptLangZh')" />
                <el-option value="en" :label="I18N.t('cfg.promptLangEn')" />
              </el-select>
              <div class="hint">{{ I18N.t('cfg.promptLangHint') }}</div>
            </el-form-item>
          </template>
        </el-form>
        <template #footer>
          <el-button @click="dlg = false">{{ I18N.t('common.cancel') }}</el-button>
          <el-button type="primary" :loading="saving" @click="save">{{ I18N.t('common.save') }}</el-button>
        </template>
      </el-dialog>
    </div>
  `,
  setup() {
    const route = router.currentRoute;
    const llmItems = ref([]);
    const dtItems = ref([]);
    const llmCount = ref(0);
    const dtCount = ref(0);
    const llmMax = ref(3);
    const dtMax = ref(1);

    const dlg = ref(false);
    const saving = ref(false);
    const editId = ref('');          // 非空 = 编辑模式（值为配置 id）

    // ---------------- 数据维护（孤儿媒体 / 备份 / 导出清理） ----------------
    const mtBusy = ref('');
    const orphanReport = ref('');
    function fmtMb(n) { return (n / 1024 / 1024).toFixed(1) + ' MB'; }
    async function scanOrphans() {
      mtBusy.value = 'scan';
      try {
        const d = await API.post('/api/maintenance/scan-orphans');
        orphanReport.value = d.orphan_count
          ? I18N.t('mt.orphanFound', d.orphan_count, fmtMb(d.orphan_bytes), fmtMb(d.media_bytes))
          : I18N.t('mt.orphanNone');
      } catch (e) { ElementPlus.ElMessage.error(e.message); }
      finally { mtBusy.value = ''; }
    }
    async function purgeOrphans() {
      if (!orphanReport.value) { ElementPlus.ElMessage.warning(I18N.t('mt.scanFirst')); return; }
      try { await ElementPlus.ElMessageBox.confirm(I18N.t('mt.purgeConfirm'), I18N.t('mt.title'), { type: 'warning' }); }
      catch (e) { return; }   // 取消
      mtBusy.value = 'purge';
      try {
        const d = await API.post('/api/maintenance/purge-orphans');
        orphanReport.value = d.message;
        ElementPlus.ElMessage.success(d.message);
      } catch (e) { ElementPlus.ElMessage.error(e.message); }
      finally { mtBusy.value = ''; }
    }
    async function backupDb() {
      mtBusy.value = 'backup';
      try {
        const d = await API.post('/api/maintenance/backup-db');
        ElementPlus.ElMessage.success(I18N.t('mt.backupDone', d.name));
      } catch (e) { ElementPlus.ElMessage.error(e.message); }
      finally { mtBusy.value = ''; }
    }
    async function cleanExports() {
      try { await ElementPlus.ElMessageBox.confirm(I18N.t('mt.exportsConfirm'), I18N.t('mt.title'), { type: 'warning' }); }
      catch (e) { return; }
      mtBusy.value = 'exports';
      try {
        const d = await API.post('/api/maintenance/clean-exports');
        ElementPlus.ElMessage.success(d.message);
      } catch (e) { ElementPlus.ElMessage.error(e.message); }
      finally { mtBusy.value = ''; }
    }
    const modelOpts = ref([]);      // 从 /models 拉取的模型 id 列表
    const loadingModels = ref(false);
    const f = reactive({
      config_type: 'llm', name: '', base_url: '', api_key: '', model: '',
      supports_vision: true,
      thinking: 'default', thinking_param: 'auto',
      model_image: '', model_video: '',
      ref_image: false, ref_video: false,   // 勾选后才图生图 / 图生视频（默认不勾选 = 文生图 / 文生视频）
      prompt_lang_image: 'default', prompt_lang_video: 'default',  // 提示词语言：default|zh|en（按模型分开）
    });

    const perfFlags = ['tiled_decoding', 'tiled_diffusion', 'tea_cache'];
    const perfTiles = ['decoding_tile_width', 'decoding_tile_height', 'decoding_tile_overlap', 'diffusion_tile_width', 'diffusion_tile_height', 'diffusion_tile_overlap'];
    const emptyGeneration = () => ({ seed: '', guidance: '', strength: '', sampler: '', loras: [], ...Object.fromEntries([...perfFlags, ...perfTiles].map(key => [key, ''])) });
    const generationOriginal = { image: {}, video: {} };
    const generation = reactive({ image: emptyGeneration(), video: emptyGeneration() });
    const generationAdvanced = ref([]);
    const loraChoices = ref([]);
    const loadingLoras = ref(false);
    const dtModels = ref([]);
    const loadingDtModels = ref(false);
    let dtModelRequest = 0;
    function invalidateDtModels() {
      dtModelRequest++;
      dtModels.value = [];
      loadingDtModels.value = false;
    }
    function dtModelChoices(kind) {
      return dtModels.value.filter(model => model.file && !!model.video === (kind === 'video'))
        .map(model => ({ file: model.file, label: model.file + (model.name ? ' · ' + model.name : '') }));
    }
    async function fetchDtModels() {
      const endpoint = f.base_url.trim();
      if (!endpoint) { ElementPlus.ElMessage.warning(I18N.t('cfg.urlRequired')); return; }
      const request = ++dtModelRequest;
      loadingDtModels.value = true;
      try {
        const result = await API.get('/api/dt-models?base_url=' + encodeURIComponent(endpoint));
        if (request !== dtModelRequest || f.base_url.trim() !== endpoint) return;
        dtModels.value = Array.isArray(result.models) ? result.models : [];
      } catch (e) {
        if (request === dtModelRequest && f.base_url.trim() === endpoint) {
          dtModels.value = [];
          ElementPlus.ElMessage.warning(I18N.t('cfg.dtModelsFailed', e.message));
        }
      } finally {
        if (request === dtModelRequest) loadingDtModels.value = false;
      }
    }
    watch(() => f.base_url, invalidateDtModels, { flush: 'sync' });
    watch(dlg, open => { if (!open) invalidateDtModels(); }, { flush: 'sync' });
    let loraRequest = 0;
    function invalidateLoras() {
      loraRequest++;
      loraChoices.value = [];
      loadingLoras.value = false;
    }
    watch(() => f.base_url, invalidateLoras, { flush: 'sync' });
    watch(dlg, open => { if (!open) invalidateLoras(); }, { flush: 'sync' });
    function loadGeneration(kind, value) {
      const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
      const { seed, guidance, strength, sampler, loras } = source;
      generationOriginal[kind] = { ...source };
      generation[kind] = {
        ...emptyGeneration(),
        seed: seed == null ? '' : String(seed), guidance: guidance == null ? '' : String(guidance),
        strength: strength == null ? '' : String(strength), sampler: sampler == null ? '' : String(sampler),
        loras: Array.isArray(loras) ? loras.map(l => ({ file: l.file || '', weight: String(l.weight == null ? 1 : l.weight) })) : [],
        ...Object.fromEntries([...perfFlags, ...perfTiles].map(key => [key, source[key] == null ? '' : String(source[key])])),
      };
    }
    async function fetchLoras() {
      if (!f.base_url.trim()) {
        ElementPlus.ElMessage.warning(I18N.t('cfg.urlRequired'));
        return;
      }
      const endpoint = f.base_url.trim();
      const request = ++loraRequest;
      loadingLoras.value = true;
      try {
        const data = await API.get('/api/dt-loras?base_url=' + encodeURIComponent(endpoint));
        if (request !== loraRequest || f.base_url.trim() !== endpoint) return;
        loraChoices.value = (data.loras || []).filter(item => item.file).map(item => ({
          file: item.file, label: (item.name && item.name !== item.file ? item.name + ' (' + item.file + ')' : item.file) + (item.version ? ' · ' + item.version : ''),
        }));
        if (!loraChoices.value.length) ElementPlus.ElMessage.info(I18N.t('cfg.genNoLoras'));
      } catch (e) {
        if (request === loraRequest && f.base_url.trim() === endpoint) ElementPlus.ElMessage.warning(I18N.t('cfg.genLoraFetchFailed', e.message));
      } finally {
        if (request === loraRequest) loadingLoras.value = false;
      }
    }
    function generationPayload(kind) {
      const g = generation[kind];
      const result = { ...generationOriginal[kind] };
      for (const key of ['seed', 'guidance', 'strength', 'sampler', 'loras', ...perfFlags, ...perfTiles]) delete result[key];
      for (const key of perfFlags) {
        if (g[key] !== '') result[key] = g[key] === 'true';
      }
      for (const key of perfTiles) {
        const text = String(g[key]).trim();
        if (!text) continue;
        const n = Number(text);
        const overlap = key.endsWith('_overlap');
        if (!Number.isInteger(n) || n % 64 !== 0 || n < (overlap ? 0 : 64) || n > (overlap ? 4032 : 4096)) throw new Error(I18N.t('cfg.perfInvalid', I18N.t('cfg.perf_' + key), overlap ? 0 : 64, overlap ? 4032 : 4096));
        result[key] = n;
      }
      for (const group of ['decoding', 'diffusion']) {
        const overlap = result[group + '_tile_overlap'];
        for (const dimension of ['width', 'height']) {
          const size = result[group + '_tile_' + dimension];
          if (overlap != null && size != null && overlap >= size) throw new Error(I18N.t('cfg.perfOverlapInvalid'));
        }
      }
      for (const [key, min, max, integer] of [['seed', -1, 4294967295, true], ['guidance', 0, 50, false], ['strength', 0, 1, false]]) {
        const text = String(g[key]).trim();
        if (!text) continue;
        const n = Number(text);
        if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) throw new Error(I18N.t('cfg.genInvalid', key, min, max));
        result[key] = n;
      }
      if (g.sampler.trim()) result.sampler = g.sampler.trim();
      if (g.loras.length) {
        const names = new Set();
        result.loras = g.loras.map(l => {
          const file = String(l.file || '').trim();
          const text = String(l.weight).trim();
          const weight = Number(text);
          if (!file || !text || !Number.isFinite(weight) || weight < -2 || weight > 2 || names.has(file)) throw new Error(I18N.t('cfg.genLoraInvalid'));
          names.add(file);
          return { file, weight };
        });
      }
      return result;
    }

    // DrawThings 在线状态：config_id → {online, models, elapsed_ms, error}（后端 30s 自动轮询，此处只是展示）
    const dtStatus = ref({});          // {config_id: {online, models, elapsed_ms, error}}
    const checkingStatus = ref(false);

    function statusText(id) {
      const s = dtStatus.value[id];
      if (!s) return I18N.t('cfg.dtStatusUnknown');
      if (!s.online) return I18N.t('cfg.dtStatusOffline');
      return I18N.t('cfg.dtStatusOnline', s.models || 0);
    }

    function statusClass(id) {
      const s = dtStatus.value[id];
      return s ? (s.online ? 'ok' : 'off') : 'unknown';
    }

    function statusTip(id) {
      const s = dtStatus.value[id];
      if (!s) return I18N.t('cfg.dtStatusUnknown');
      if (!s.online) return I18N.t('cfg.dtStatusErrTip', s.error || '');
      const row = dtItems.value.find(r => r.id === id);
      return I18N.t('cfg.dtStatusOkTip', s.elapsed_ms, row ? row.base_url : '');
    }

    async function checkAllStatus() {
      if (checkingStatus.value) return;
      checkingStatus.value = true;
      try {
        const data = await API.get('/api/dt-status');
        dtStatus.value = data.statuses || {};
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      } finally {
        checkingStatus.value = false;
      }
    }

    async function checkStatusOne(id) {
      try {
        dtStatus.value = { ...dtStatus.value, [id]: await API.get('/api/dt-status?config_id=' + encodeURIComponent(id)) };
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }

    async function load() {
      try {
        const data = await API.get('/api/configs');
        llmItems.value = data.llm_items;
        dtItems.value = data.dt_items;
        llmCount.value = data.llm_count;
        dtCount.value = data.drawthing_count;
        llmMax.value = data.llm_max;
        dtMax.value = data.dt_max;
        if (dtItems.value.length) checkAllStatus();   // 配置列表变化后刷新在线徽标
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }

    // 基础配置（语言/主题为本地偏好，不走后端；默认配置/默认参数存后端）
    const lang = ref(I18N.current());
    const theme = ref(Theme.current());
    // 顶栏也能切换语言/主题：订阅变更，保持本页单选组同步（不重建组件）。
    // onChange 现在返回退订函数，卸载时必须退订，否则每次进 /configs 都永久新增监听
    const offLang = I18N.onChange(v => { lang.value = v; });
    const offTheme = Theme.onChange(v => { theme.value = v; });
    const s = reactive({
      default_llm_config_id: '', default_dt_config_id: '',
    });
    const savingBasic = ref(false);

    function setLang(l) { I18N.set(l); }
    function setTheme(t) { Theme.set(t); }

    async function loadBasic() {
      try {
        Object.assign(s, await API.get('/api/settings'));
      } catch (e) { /* 拉取失败用默认值即可 */ }
    }

    async function saveBasic() {
      savingBasic.value = true;
      try {
        Object.assign(s, await API.put('/api/settings', { ...s }));
        ElementPlus.ElMessage.success(I18N.t('cfg.saved'));
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      } finally {
        savingBasic.value = false;
      }
    }

    // 深链 /configs?ctype=drawthings（来自项目/新建页）→ 滚动到 DrawThings 分区
    const sections = [
      { id: 'sec-basic', icon: 'settings', label: 'cfg.secBasic', sub: 'cfg.secBasicSub' },
      { id: 'sec-llm', ico: 'LLM', label: 'cfg.secLlm', sub: 'cfg.secLlmSub' },
      { id: 'sec-dt', ico: 'DT', label: 'cfg.secDt', sub: 'cfg.secDtSub' },
      { id: 'sec-maint', icon: 'wrench', label: 'mt.title', sub: 'mt.hint' },
    ];
    const activeSec = ref('sec-basic');
    function scrollSection(id) {
      activeSec.value = id;
      const el = document.getElementById(id);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    function scrollByQuery() {
      if (route.value.query.ctype === 'drawthings') {
        const el = document.getElementById('sec-dt');
        if (el) setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
      }
    }
    watch(() => route.value.query.ctype, scrollByQuery);  // 已在配置页时点深链也能定位

    const urlPh = computed(() => {
      if (f.config_type === 'llm') return 'http://127.0.0.1:11434/v1';
      return '127.0.0.1:7859';
    });
    const urlHint = computed(() => {
      if (f.config_type === 'llm') return I18N.t('cfg.urlHintLlm');
      return I18N.t('cfg.urlHintGrpc');
    });

    function openNew(type) {
      invalidateLoras();
      invalidateDtModels();
      editId.value = '';
      Object.assign(f, {
        config_type: type, name: '', base_url: '', api_key: '', model: '',
        supports_vision: true,
        thinking: 'default', thinking_param: 'auto',
        model_image: '', model_video: '',
        ref_image: false, ref_video: false,
        prompt_lang_image: 'default', prompt_lang_video: 'default',
      });
      modelOpts.value = [];
      loraChoices.value = [];
      generationAdvanced.value = [];
      loadGeneration('image', {});
      loadGeneration('video', {});
      dlg.value = true;
    }

    function openFlowEdit(target) {
      const items = target.type === 'llm' ? llmItems.value : dtItems.value;
      const row = items.find(item => item.id === target.id);
      if (row) openEdit(target.type, row);
    }

    function openEdit(type, row) {
      invalidateLoras();
      invalidateDtModels();
      editId.value = row.id;
      // 先重置**全部**字段：否则上一个编辑的 LLM 的 api_key/model/thinking 会残留在 f 里，
      // save() 把整个 f POST 出去时，会把 LLM 的 api_key 写进 DrawThings 配置行。
      Object.assign(f, {
        config_type: type, name: '', base_url: '', api_key: '', model: '',
        supports_vision: false,
        thinking: 'default', thinking_param: 'auto',
        model_image: '', model_video: '',
        ref_image: false, ref_video: false,
        prompt_lang_image: 'default', prompt_lang_video: 'default',
      });
      if (type === 'drawthings') {
        loraChoices.value = [];
        generationAdvanced.value = [];
        loadGeneration('image', row.generation_image);
        loadGeneration('video', row.generation_video);
        Object.assign(f, {
          name: row.name, base_url: row.base_url,
          model_image: row.model_image || '', model_video: row.model_video || '',
          ref_image: !!row.ref_image, ref_video: !!row.ref_video,
          prompt_lang_image: row.prompt_lang_image || 'default',
          prompt_lang_video: row.prompt_lang_video || 'default',
        });
        if (f.base_url) fetchLoras();
      } else {
        Object.assign(f, {
          name: row.name, base_url: row.base_url,
          api_key: '', model: row.model,
          supports_vision: row.supports_vision === 'yes',
          thinking: row.thinking || 'default',
          thinking_param: row.thinking_param || 'auto',
        });
        modelOpts.value = row.model ? [row.model] : [];
      }
      dlg.value = true;
      if (type === 'drawthings' && f.base_url) fetchDtModels();
    }

    async function fetchModels() {
      if (!f.base_url) {
        ElementPlus.ElMessage.warning(I18N.t('cfg.urlRequired'));
        return;
      }
      loadingModels.value = true;
      try {
        let qs = '/api/llm/models?base_url=' + encodeURIComponent(f.base_url) +
                 '&api_key=' + encodeURIComponent(f.api_key || '');
        if (editId.value) qs += '&config_id=' + editId.value;  // 编辑时：Key 留空则用库里已存的
        const data = await API.get(qs);
        modelOpts.value = data.models;
        if (!data.models.length) ElementPlus.ElMessage.warning(I18N.t('cfg.noModels'));
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      } finally {
        loadingModels.value = false;
      }
    }

    async function save() {
      saving.value = true;
      try {
        const payload = { ...f };
        if (f.config_type === 'drawthings') {
          payload.generation_image = generationPayload('image');
          payload.generation_video = generationPayload('video');
        }
        if (editId.value) {
          await API.put(`/api/configs/${f.config_type}/${editId.value}`, payload);
        } else {
          await API.post('/api/configs', payload);
        }
        ElementPlus.ElMessage.success(I18N.t('cfg.saved'));
        dlg.value = false;
        load();
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      } finally {
        saving.value = false;
      }
    }

    async function del(ctype, row) {
      try {
        await API.post(`/api/configs/${ctype}/${row.id}/delete`);
        ElementPlus.ElMessage.success(I18N.t('cfg.deleted'));
        load();
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }

    const fmt = (s) => (s || '').slice(0, 19).replace('T', ' ');
    let statusTimer = null;
    onMounted(() => {
      load(); loadBasic(); scrollByQuery();
      // 在线徽标轮询：30s 一次（后端有 3s 结果缓存，多个配置同端点只建一次连）；页面隐藏时不打扰
      statusTimer = setInterval(() => { if (!document.hidden) checkAllStatus(); }, 30000);
    });
    onBeforeUnmount(() => {
      offLang && offLang();
      offTheme && offTheme();
      if (statusTimer) { clearInterval(statusTimer); statusTimer = null; }
    });
    return {
      llmItems, dtItems, llmCount, dtCount, llmMax, dtMax, dlg, saving, f, generation, generationAdvanced, loraChoices, loadingLoras, fetchLoras, editId, modelOpts, loadingModels,
      lang, theme, s, savingBasic, setLang, setTheme, saveBasic,
      urlPh, urlHint, load, openNew, openEdit, fetchModels, save, del, fmt, scrollSection, sections, activeSec,
      dtStatus, openFlowEdit, checkingStatus, checkAllStatus, checkStatusOne, statusText, statusClass, statusTip,
      dtModelChoices, loadingDtModels, fetchDtModels,
      mtBusy, orphanReport, scanOrphans, purgeOrphans, backupDb, cleanExports,
    };
  },
};
