// 漫画项目流程：分页限制节点数量；跳转仍由项目页面执行。
window.Views = window.Views || {};
Views.comicProjectFlow = {
  props: ['seasons', 'chapters', 'projectId'],
  emits: ['open-season', 'open-chapter'],
  components: { VueFlow: window.VueFlowCore && window.VueFlowCore.VueFlow },
  template: `
    <section class="project-flow" :aria-label="I18N.t('p.flowTitle')">
      <div class="project-flow-head">
        <div><strong>{{ I18N.t('p.flowTitle') }}</strong></div>
        <button type="button" class="project-flow-toggle" :aria-expanded="expanded" @click="expanded = !expanded">{{ expanded ? I18N.t('p.flowHide') : I18N.t('p.flowShow') }}</button>
      </div>
      <div v-for="job in runningJobs" :key="job.id" class="project-flow-running" role="status">{{ I18N.t('p.flowRunning') }}<template v-if="job.note"> · {{ job.note }}</template></div>
      <template v-if="expanded">
        <div class="project-flow-toolbar">
          <label>{{ I18N.t('p.flowScope') }} <select v-model="scope"><option value="all">{{ I18N.t('p.flowAll') }}</option><option v-for="s in seasons" :key="s.id" :value="s.id">{{ s.title || I18N.t('p.season', s.number) }}</option></select></label>
          <div class="project-flow-pages"><button type="button" :disabled="page === 0" @click="page--">{{ I18N.t('p.flowPrev') }}</button><span>{{ page + 1 }} / {{ pages }}</span><button type="button" :disabled="page + 1 >= pages" @click="page++">{{ I18N.t('p.flowNext') }}</button></div>
        </div>
        <p v-if="!items.length" class="project-flow-empty">{{ scope === 'all' ? I18N.t('p.flowEmptySeasons') : I18N.t('p.flowEmptyChapters') }}</p>
        <template v-else>
          <vue-flow v-if="flowAvailable" :key="scope + ':' + page + ':' + pageItems.length" class="project-flow-canvas" :nodes="nodes" :edges="edges" :nodes-draggable="false" :nodes-connectable="false" :elements-selectable="false" :fit-view-on-init="true" :min-zoom="0.15" :max-zoom="2" @node-click="onNodeClick" />
          <div class="project-flow-accessible" :aria-label="I18N.t('p.flowList')"><button v-for="item in pageItems" :key="item.key" type="button" @click="open(item)">{{ item.label }}</button></div>
        </template>
      </template>
    </section>`,
  setup(props, { emit }) {
    const expanded = ref(true), scope = ref('all'), page = ref(0), size = 30;
    const flowAvailable = !!(window.VueFlowCore && window.VueFlowCore.VueFlow);
    const runningJobs = computed(() => Object.values(Tasks.store.jobs).filter(j => j.scope === 'comic' && j.target_id === props.projectId && j.status === 'running'));
    const items = computed(() => {
      const grouped = new Map();
      for (const c of (props.chapters || [])) { const list = grouped.get(c.season_id) || []; list.push(c); grouped.set(c.season_id, list); }
      if (scope.value === 'all') return (props.seasons || []).map(s => {
        const list = grouped.get(s.id) || [], done = list.filter(c => c.status === 'done').length;
        return { key: 's-' + s.id, seasonId: s.id, label: (s.title || I18N.t('p.season', s.number)) + ' · ' + done + '/' + list.length };
      });
      return (grouped.get(scope.value) || []).map(c => ({ key: 'c-' + c.index, seasonId: scope.value, index: c.index,
        label: I18N.t('p.ch', c.index + 1) + (c.title ? ' · ' + c.title : '') + ' · ' + I18N.t(c.status === 'done' ? 'p.flowDone' : c.status === 'error' ? 'p.flowError' : 'p.flowPending'), status: c.status }));
    });
    const pages = computed(() => Math.max(1, Math.ceil(items.value.length / size)));
    watch(scope, () => { page.value = 0; });
    watch(pages, n => { if (page.value >= n) page.value = n - 1; });
    watch(() => props.seasons, seasons => { if (scope.value !== 'all' && !(seasons || []).some(s => s.id === scope.value)) scope.value = 'all'; });
    const pageItems = computed(() => items.value.slice(page.value * size, (page.value + 1) * size));
    const nodes = computed(() => pageItems.value.map((item, i) => ({ id: item.key, position: { x: (i % 5) * 250, y: Math.floor(i / 5) * 115 }, data: { label: item.label }, class: 'flow-node-' + (item.status === 'done' ? 'done' : item.status === 'error' ? 'error' : 'pending') })));
    const edges = computed(() => pageItems.value.slice(1).map((item, i) => ({ id: 'e-' + i, source: pageItems.value[i].key, target: item.key, type: 'smoothstep' })));
    function open(item) {
      if (item.index === undefined) { scope.value = item.seasonId; emit('open-season', item.seasonId); }
      else emit('open-chapter', item.seasonId, item.index);
    }
    function onNodeClick(event) { const item = pageItems.value.find(x => x.key === event.node.id); if (item) open(item); }
    return { I18N, runningJobs, expanded, scope, page, pages, items, pageItems, nodes, edges, flowAvailable, onNodeClick, open };
  },
};
