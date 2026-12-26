// 新建小说创作表单（仅小说走向）：模型（LLM 配置）+ 项目名称。
// 小说是纯文字创作：无 DrawThings 配置、无一句话创意；标题/全局要求在项目内编辑。
// 与漫画/短剧创作完全独立（不共用组件）：另有 create-form-comic.js / create-form-drama.js
window.Views = window.Views || {};

Views.createFormNovel = {
  emits: ['created'],
  template: `
    <el-form label-position="top">
      <el-form-item :label="I18N.t('cf.llm')" required>
        <el-select v-model="f.llm" :placeholder="I18N.t('cf.llmPh')" style="width: 100%">
          <el-option v-for="c in llms" :key="c.id" :value="c.id"
                     :label="c.name + '（' + c.model + '）'" />
          <el-option v-if="!llms.length" value="" :label="I18N.t('cf.llmNone')" />
        </el-select>
        <div class="hint">{{ I18N.t('cf.llmHint') }}<el-link :underline="false" type="primary" @click="toConfigs">{{ I18N.t('cf.newLlm') }}</el-link></div>
      </el-form-item>
      <el-form-item :label="I18N.t('cf.pName')" required>
        <el-input v-model="f.name" maxlength="100" :placeholder="I18N.t('cf.pNamePh')" />
      </el-form-item>
      <el-button type="primary" :loading="saving" @click="submit">{{ I18N.t('cf.start') }}</el-button>
    </el-form>
  `,
  setup(props, { emit }) {
    const llms = ref([]);
    const saving = ref(false);
    const f = reactive({ llm: '', name: '' });

    async function load() {
      try {
        const data = await API.get('/api/choices');
        llms.value = data.llm_configs;
      } catch (e) {
        llms.value = [];
        ElementPlus.ElMessage.error(I18N.t('cf.loadFail', e.message));
      }
      try {
        const s = await API.get('/api/settings');
        if (s.default_llm_config_id && llms.value.some(c => c.id === s.default_llm_config_id)) {
          f.llm = s.default_llm_config_id;
        }
      } catch (e) { /* 无默认配置则保持手选 */ }
    }

    async function submit() {
      if (!f.llm) { ElementPlus.ElMessage.warning(I18N.t('cf.wLlm')); return; }
      if (!f.name.trim()) { ElementPlus.ElMessage.warning(I18N.t('cf.pNameReq')); return; }
      saving.value = true;
      try {
        const data = await API.post('/api/novels', {
          name: f.name.trim(),
          llm_config_id: f.llm,
        });
        emit('created', data.id, 'novel');
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      } finally {
        saving.value = false;
      }
    }

    onMounted(load);
    return { f, llms, saving, submit,
             toConfigs: () => window.dispatchEvent(new CustomEvent('st-open-settings', { detail: { section: 'llm' } })) };
  },
};