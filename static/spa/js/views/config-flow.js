// 配置关系图展示连接和 LLM 模型；作品级的 Draw Things 模型与 LoRA 在作品中选择。
window.Views = window.Views || {};
window.ConfigFlow = (() => {
  function build(llms, dts, statuses, page, t) {
    const nodes = [], edges = [], targets = {};
    let y = 0;
    function node(id, label, x, top, type, rowId, state) {
      nodes.push({ id, position: { x, y: top }, data: { label }, class: 'cfg-flow-node-' + (state || 'normal') });
      targets[id] = { type, id: rowId };
    }
    (llms || []).forEach((row, index) => {
      const id = 'llm-' + index;
      node(id, 'LLM · ' + (row.name || ''), 0, y, 'llm', row.id);
      if (row.model) {
        const model = id + '-model';
        node(model, t('cfg.model') + ' · ' + row.model, 260, y, 'llm', row.id);
        edges.push({ id: id + '>' + model, source: id, target: model, type: 'smoothstep' });
      }
      y += 100;
    });
    (dts || []).forEach((row, index) => {
      const status = (statuses || {})[row.id];
      const state = !status ? 'unknown' : status.online ? 'online' : 'offline';
      const label = !status ? t('cfg.dtStatusUnknown') : status.online ? t('cfg.dtStatusOnline', status.models || 0) : t('cfg.dtStatusOffline');
      node('dt-' + index, 'Draw Things · ' + (row.name || '') + ' · ' + label, 0, y, 'drawthings', row.id, state);
      y += 100;
    });
    return { nodes, edges, targets, pages: 1, page: 0, totalLoras: 0 };
  }
  return { build };
})();
Views.configFlow = {
  props: ['llms', 'dts', 'statuses'],
  emits: ['edit'],
  components: { VueFlow: window.VueFlowCore && window.VueFlowCore.VueFlow },
  template: `
    <section class="cfg-flow" :aria-label="I18N.t('cfg.flowTitle')">
      <div class="cfg-flow-head"><strong>{{ I18N.t('cfg.flowTitle') }}</strong></div>
      <p v-if="!graph.nodes.length" class="cfg-flow-empty">{{ I18N.t('cfg.flowEmpty') }}</p>
      <template v-else>
        <vue-flow v-if="flowAvailable" :key="graph.nodes.length" class="cfg-flow-canvas" :nodes="graph.nodes" :edges="graph.edges" :nodes-draggable="false" :nodes-connectable="false" :elements-selectable="false" :fit-view-on-init="true" :min-zoom="0.1" :max-zoom="2" @node-click="onNodeClick" />
        <div class="cfg-flow-list" :aria-label="I18N.t('cfg.flowList')"><button v-for="node in graph.nodes" :key="node.id" type="button" @click="open(node.id)">{{ node.data.label }}</button></div>
      </template>
    </section>`,
  setup(props, { emit }) {
    const flowAvailable = !!(window.VueFlowCore && window.VueFlowCore.VueFlow);
    const graph = computed(() => ConfigFlow.build(props.llms, props.dts, props.statuses, 0, I18N.t));
    function open(id) { const target = graph.value.targets[id]; if (target) emit('edit', target); }
    function onNodeClick(event) { open(event.node.id); }
    return { I18N, graph, flowAvailable, open, onNodeClick };
  },
};
