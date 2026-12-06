// 配置关系图只读取配置列表中实际保存的模型和 LoRA，不复制端点或密钥。
window.Views = window.Views || {};
window.ConfigFlow = (() => {
  const pageSize = 12;
  function build(llms, dts, statuses, page, t) {
    const nodes = [], edges = [], targets = {}, loras = [];
    let y = 0;
    function node(id, label, x, top, type, rowId, state) {
      nodes.push({ id, position: { x, y: top }, data: { label }, class: 'cfg-flow-node-' + (state || 'normal') });
      targets[id] = { type, id: rowId };
    }
    function edge(source, target) { edges.push({ id: source + '>' + target, source, target, type: 'smoothstep' }); }
    (llms || []).forEach((row, index) => {
      const id = 'llm-' + index;
      node(id, 'LLM · ' + (row.name || ''), 0, y, 'llm', row.id);
      if (row.model) {
        const model = id + '-model';
        node(model, t('cfg.model') + ' · ' + row.model, 260, y, 'llm', row.id);
        edge(id, model);
      }
      y += 100;
    });
    (dts || []).forEach((row, index) => {
      for (const kind of ['image', 'video']) {
        const generation = row['generation_' + kind];
        const list = generation && Array.isArray(generation.loras) ? generation.loras : [];
        list.forEach((lora, loraIndex) => { if (lora && lora.file) loras.push({ index, kind, loraIndex, lora }); });
      }
    });
    const pages = Math.max(1, Math.ceil(loras.length / pageSize));
    const safePage = Math.min(Math.max(0, page), pages - 1);
    const visible = loras.slice(safePage * pageSize, (safePage + 1) * pageSize);
    (dts || []).forEach((row, index) => {
      const root = 'dt-' + index, start = y;
      const status = (statuses || {})[row.id];
      const state = !status ? 'unknown' : status.online ? 'online' : 'offline';
      const statusLabel = !status ? t('cfg.dtStatusUnknown') : status.online ? t('cfg.dtStatusOnline', status.models || 0) : t('cfg.dtStatusOffline');
      for (const kind of ['image', 'video']) {
        const branch = root + '-' + kind;
        const model = row['model_' + kind];
        const selected = visible.filter(item => item.index === index && item.kind === kind);
        node(branch, t(kind === 'image' ? 'cfg.genImage' : 'cfg.genVideo') + ' · ' + (model || t('cfg.flowNoModel')), 260, y, 'drawthings', row.id);
        edge(root, branch);
        selected.forEach((item, i) => {
          const id = branch + '-lora-' + item.loraIndex;
          const weight = item.lora.weight == null ? 1 : item.lora.weight;
          node(id, 'LoRA · ' + item.lora.file + ' × ' + weight, 520, y + i * 90, 'drawthings', row.id);
          edge(branch, id);
        });
        y += Math.max(1, selected.length) * 90;
      }
      node(root, 'Draw Things · ' + (row.name || '') + ' · ' + statusLabel, 0, start, 'drawthings', row.id, state);
      y += 25;
    });
    return { nodes, edges, targets, pages, page: safePage, totalLoras: loras.length };
  }
  return { build, pageSize };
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
        <div v-if="graph.pages > 1" class="cfg-flow-pages">
          <span>{{ I18N.t('cfg.flowLoraPage', graph.totalLoras) }}</span>
          <button type="button" :disabled="graph.page === 0" @click="page = graph.page - 1">{{ I18N.t('cfg.flowPrevious') }}</button>
          <span>{{ graph.page + 1 }} / {{ graph.pages }}</span>
          <button type="button" :disabled="graph.page + 1 >= graph.pages" @click="page = graph.page + 1">{{ I18N.t('cfg.flowNext') }}</button>
        </div>
        <vue-flow v-if="flowAvailable" :key="graph.page + ':' + graph.nodes.length" class="cfg-flow-canvas" :nodes="graph.nodes" :edges="graph.edges" :nodes-draggable="false" :nodes-connectable="false" :elements-selectable="false" :fit-view-on-init="true" :min-zoom="0.1" :max-zoom="2" @node-click="onNodeClick" />
        <div class="cfg-flow-list" :aria-label="I18N.t('cfg.flowList')"><button v-for="node in graph.nodes" :key="node.id" type="button" @click="open(node.id)">{{ node.data.label }}</button></div>
      </template>
    </section>`,
  setup(props, { emit }) {
    const page = ref(0);
    const flowAvailable = !!(window.VueFlowCore && window.VueFlowCore.VueFlow);
    const graph = computed(() => ConfigFlow.build(props.llms, props.dts, props.statuses, page.value, I18N.t));
    function open(id) { const target = graph.value.targets[id]; if (target) emit('edit', target); }
    function onNodeClick(event) { open(event.node.id); }
    return { I18N, page, graph, flowAvailable, open, onNodeClick };
  },
};
