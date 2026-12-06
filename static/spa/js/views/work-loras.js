// 作品级 LoRA 选择：null 继承旧连接配置，数组（包括空数组）为作品覆盖。
window.Views = window.Views || {};
Views.workLoras = {
  props: { modelValue: { default: null }, configId: { default: '' }, label: String },
  emits: ['update:modelValue'],
  template: `
    <el-form-item :label="label">
      <div style="width:100%">
        <el-checkbox :model-value="modelValue === null" @change="inherit">{{ I18N.t('cfg.loraInherit') }}</el-checkbox>
        <template v-if="modelValue !== null">
          <div v-for="(item, index) in modelValue" :key="index" style="display:flex; gap:8px; margin-bottom:8px; width:100%">
            <el-select :model-value="item.file" @update:model-value="update(index, 'file', $event)" filterable allow-create default-first-option style="flex:1; min-width:0" :placeholder="I18N.t('cfg.genLoraFile')">
              <el-option v-for="choice in choices" :key="choice.file" :value="choice.file" :label="choice.label" />
            </el-select>
            <el-input-number :model-value="item.weight" @update:model-value="update(index, 'weight', $event)" :min="-2" :max="2" :step="0.1" :aria-label="I18N.t('cfg.genLoraWeight')" style="width:125px" />
            <el-button @click="remove(index)">{{ I18N.t('cfg.genRemove') }}</el-button>
          </div>
          <el-button @click="add">{{ I18N.t('cfg.genAdd') }}</el-button>
          <el-button :loading="loading" @click="fetchChoices">{{ I18N.t('cfg.genFetchLoras') }}</el-button>
          <div class="hint">{{ I18N.t('cfg.loraWorkHint') }}</div>
        </template>
      </div>
    </el-form-item>
  `,
  setup(props, { emit }) {
    const choices = ref([]), loading = ref(false);
    let request = 0;
    watch(() => props.configId, () => { request++; choices.value = []; loading.value = false; });
    function inherit(value) { emit('update:modelValue', value ? null : []); }
    function add() { emit('update:modelValue', [...(props.modelValue || []), { file: '', weight: 1 }]); }
    function remove(index) { emit('update:modelValue', props.modelValue.filter((_, i) => i !== index)); }
    function update(index, key, value) { emit('update:modelValue', props.modelValue.map((item, i) => i === index ? { ...item, [key]: value } : item)); }
    async function fetchChoices() {
      if (!props.configId) return;
      const current = ++request;
      loading.value = true;
      try {
        const data = await API.get('/api/dt-loras?config_id=' + encodeURIComponent(props.configId));
        if (current !== request) return;
        choices.value = (data.loras || []).filter(x => x.file).map(x => ({ file: x.file, label: x.file + (x.name && x.name !== x.file ? ' · ' + x.name : '') }));
        if (!choices.value.length) ElementPlus.ElMessage.info(I18N.t('cfg.genNoLoras'));
      } catch (e) {
        if (current === request) ElementPlus.ElMessage.warning(I18N.t('cfg.genLoraFetchFailed', e.message));
      } finally { if (current === request) loading.value = false; }
    }
    return { choices, loading, inherit, add, remove, update, fetchChoices };
  },
};
