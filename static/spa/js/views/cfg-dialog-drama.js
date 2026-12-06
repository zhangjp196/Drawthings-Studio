// 短剧项目页 —— 项目设置弹框（短剧专属，不与漫画共享）：LLM / DrawThings / 图像+视频模型 / 参考图开关 / 自动评分。
window.Views = window.Views || {};

Views.dramaCfgDialog = {
  components: { WorkLoras: Views.workLoras },
  props: {
    modelValue: { type: Boolean, default: false },
    cfg: { type: Object, required: true },       // {llm,dt,dt_model_i,dt_ref_i,dt_model_v,dt_ref_v,score,score_min,redo,stop_low}
    llmConfigs: { type: Array, default: () => [] },
    dtConfigs: { type: Array, default: () => [] },
    imgChoices: { type: Array, default: () => [] },
    vidChoices: { type: Array, default: () => [] },
    busy: { type: Boolean, default: false },
  },
  emits: ['update:modelValue', 'save', 'new-config'],
  data() { return { activeTab: 'general' }; },
  watch: {
    modelValue(open) { if (open) this.activeTab = 'general'; },
    'cfg.dt'(value) { if (!value && this.activeTab !== 'general') this.activeTab = 'general'; },
  },
  template: `
    <el-dialog class="ds-tabbed-dialog" :model-value="modelValue" @update:model-value="$emit('update:modelValue', $event)"
               :title="I18N.t('p.cfgTitle')" width="540px">
      <p class="hint">{{ I18N.t('p.cfgHint') }}</p>
      <el-form label-position="top">
        <el-tabs v-model="activeTab">
          <el-tab-pane name="general" :label="I18N.t('cfg.tabGeneral')">
        <el-form-item :label="I18N.t('cf.llm')">
          <el-select v-model="cfg.llm" style="width: 100%">
            <el-option v-for="c in llmConfigs" :key="c.id" :value="c.id"
                       :label="c.name + '（' + c.model + '）'" />
          </el-select>
        </el-form-item>
        <el-form-item :label="I18N.t('cf.dt')">
          <el-select v-model="cfg.dt" style="width: 100%">
            <el-option v-for="c in dtConfigs" :key="c.id" :value="c.id" :label="c.name" />
            <el-option v-if="!dtConfigs.length" value="" :label="I18N.t('cf.dtNone')" />
          </el-select>
          <div class="hint">{{ I18N.t('cf.dtHint') }}<el-link :underline="false" type="primary" @click="$emit('new-config')">{{ I18N.t('cf.newCfg') }}</el-link></div>
        </el-form-item>
        <el-form-item v-if="cfg.dt" :label="I18N.t('cfg.maxSide')">
          <el-select v-model="cfg.dt_side" style="width: 220px;">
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
        <el-form-item :label="I18N.t('p.scoreAuto')">
          <div class="score-opts">
            <el-checkbox v-model="cfg.score">{{ I18N.t('p.scoreAutoLabel') }}</el-checkbox>
            <el-checkbox v-model="cfg.redo" :disabled="!cfg.score">{{ I18N.t('p.scoreRedoLabel') }}</el-checkbox>
            <el-checkbox v-model="cfg.stop_low" :disabled="!cfg.score">{{ I18N.t('p.scoreStopLowLabel') }}</el-checkbox>
            <div class="res-row" style="margin: 2px 0;">
              <span class="muted small">{{ I18N.t('p.scoreMin') }}</span>
              <el-input-number v-model="cfg.score_min" :min="0" :max="100" size="small" :disabled="!cfg.score" />
            </div>
            <div class="hint" style="margin: 2px 0 0;">{{ I18N.t('d.scoreAutoHint') }}</div>
          </div>
        </el-form-item>
          </el-tab-pane>
          <el-tab-pane name="image" :label="I18N.t('cfg.tabImage')" :disabled="!cfg.dt">
        <el-form-item v-if="cfg.dt" :label="I18N.t('cf.dtModelImage')">
          <el-select v-model="cfg.dt_model_i" filterable allow-create clearable style="width: 100%"
                     :placeholder="I18N.t('cf.dtModelPh')">
            <el-option :value="''" :label="I18N.t('cf.dtModelFollow')" />
            <el-option v-for="m in imgChoices" :key="'i' + m.file" :value="m.file" :label="m.label" />
          </el-select>
          <el-checkbox v-model="cfg.dt_ref_i" style="margin-top:4px;">{{ I18N.t('cfg.refImage') }}</el-checkbox>
        </el-form-item>
        <work-loras v-if="cfg.dt" v-model="cfg.loras_i" :config-id="cfg.dt" :label="I18N.t('cfg.genLorasImage')" />
        <el-form-item v-if="cfg.dt" :label="I18N.t('cfg.maxStepsImage')">
          <el-input-number v-model="cfg.dt_steps_i" :min="0" :max="200" :step="1" controls-position="right" style="width: 110px;" />
          <div class="hint">{{ I18N.t('cfg.maxStepsHint') }}</div>
        </el-form-item>
          </el-tab-pane>
          <el-tab-pane name="video" :label="I18N.t('cfg.tabVideo')" :disabled="!cfg.dt">
        <el-form-item v-if="cfg.dt" :label="I18N.t('cf.dtModelVideo')">
          <el-select v-model="cfg.dt_model_v" filterable allow-create clearable style="width: 100%"
                     :placeholder="I18N.t('cf.dtModelPh')">
            <el-option :value="''" :label="I18N.t('cf.dtModelFollow')" />
            <el-option v-for="m in vidChoices" :key="'v' + m.file" :value="m.file" :label="m.label" />
          </el-select>
          <el-checkbox v-model="cfg.dt_ref_v" style="margin-top:4px;">{{ I18N.t('cfg.refVideo') }}</el-checkbox>
        </el-form-item>
        <work-loras v-if="cfg.dt" v-model="cfg.loras_v" :config-id="cfg.dt" :label="I18N.t('cfg.genLorasVideo')" />
        <el-form-item v-if="cfg.dt" :label="I18N.t('cfg.maxStepsVideo')">
          <el-input-number v-model="cfg.dt_steps_v" :min="0" :max="200" :step="1" controls-position="right" style="width: 110px;" />
          <div class="hint">{{ I18N.t('cfg.maxStepsHintVideo') }}</div>
        </el-form-item>
        <el-form-item v-if="cfg.dt" :label="I18N.t('cfg.maxSeconds')">
          <el-input-number v-model="cfg.dt_seconds" :min="0" :max="10" :step="1" controls-position="right" style="width: 110px;" />
          <div class="hint">{{ I18N.t('cfg.maxSecondsHint') }}</div>
        </el-form-item>
          </el-tab-pane>
        </el-tabs>
      </el-form>
      <template #footer>
        <el-button @click="$emit('update:modelValue', false)">{{ I18N.t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="busy" @click="$emit('save')">{{ I18N.t('p.cfgSave') }}</el-button>
      </template>
    </el-dialog>
  `,
};
