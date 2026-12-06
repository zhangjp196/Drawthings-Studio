// 微创作流程图：只使用作品视图和任务中心快照，不展示端点或密钥。
window.Views = window.Views || {};
Views.microFlow = {
  props: ['data', 'workId'],
  emits: ['configure', 'sessions', 'tasks'],
  components: { VueFlow: window.VueFlowCore && window.VueFlowCore.VueFlow },
  template: `
    <section class="micro-flow" :aria-label="I18N.t('mw.flowTitle')">
      <div class="micro-flow-head">
        <strong>{{ I18N.t('mw.flowTitle') }}</strong>
        <button type="button" :aria-expanded="expanded" @click="expanded = !expanded">{{ I18N.t(expanded ? 'mw.flowHide' : 'mw.flowShow') }}</button>
      </div>
      <template v-if="expanded">
        <vue-flow v-if="available" class="micro-flow-canvas" :nodes="nodes" :edges="edges"
          :nodes-draggable="false" :nodes-connectable="false" :elements-selectable="false"
          :fit-view-on-init="true" :min-zoom="0.3" :max-zoom="2" @node-click="onNodeClick" />
        <div class="micro-flow-actions" :aria-label="I18N.t('mw.flowTitle')">
          <button v-for="item in items" :key="item.id" type="button" @click="open(item.id)">{{ item.label }}</button>
        </div>
      </template>
    </section>`,
  setup(props, { emit }) {
    const expanded = ref(true);
    const available = !!(window.VueFlowCore && window.VueFlowCore.VueFlow);
    const items = computed(() => Views.microFlowItems(props.data, props.workId,
      window.Tasks && Tasks.store ? Object.values(Tasks.store.jobs) : [], I18N.t));
    const nodes = computed(() => items.value.map((item, i) => ({
      id: item.id, position: { x: i * 240, y: 0 }, data: { label: item.label }
    })));
    const edges = computed(() => items.value.slice(1).map((item, i) => ({
      id: 'edge-' + item.id, source: items.value[i].id, target: item.id, type: 'smoothstep'
    })));
    function open(id) { emit(id === 'sessions' ? 'sessions' : id === 'tasks' ? 'tasks' : 'configure'); }
    function onNodeClick(event) { if (event && event.node) open(event.node.id); }
    return { I18N, expanded, available, items, nodes, edges, open, onNodeClick };
  }
};

// 独立纯函数便于验证：仅输出允许展示的字段。
Views.microFlowItems = function (data, workId, jobs, t) {
  const w = (data && data.work) || {};
  const llm = ((data && data.llm_configs) || []).find(c => c.id === w.llm_config_id);
  const dt = ((data && data.drawthing_configs) || []).find(c => c.id === w.drawthings_config_id);
  const model = (value, fallback) => value || fallback || '';
  const enabled = value => !!value && value !== '__none__';
  const image = dt && enabled(model(w.dt_model_image, dt.model_image));
  const video = dt && enabled(model(w.dt_model_video, dt.model_video));
  const capabilities = [];
  if (w.vision) capabilities.push(t('mw.flowVision'));
  if (image) capabilities.push(t('mw.flowImage'));
  if (video) capabilities.push(t('mw.flowVideo'));
  const active = (jobs || []).filter(j => j && j.scope === 'micro' && j.target_id === workId && j.status === 'running').length;
  return [
    { id: 'llm', label: t('mc.llm') + ' · ' + (w.llm_name || t('mw.flowUnconfigured')) + (llm && llm.model ? ' · ' + llm.model : '') + (w.vision ? ' · ' + t('mw.flowVision') : '') },
    { id: 'dt', label: t('mc.dt') + ' · ' + (w.dt_name || t('mw.dtNone')) + (capabilities.filter(x => x !== t('mw.flowVision')).length ? ' · ' + capabilities.filter(x => x !== t('mw.flowVision')).join(' / ') : '') },
    { id: 'sessions', label: t('mw.flowSessions') + ' · ' + ((data && data.sessions) || []).length },
    { id: 'tasks', label: t('mw.flowRunning') + ' · ' + active }
  ];
};
