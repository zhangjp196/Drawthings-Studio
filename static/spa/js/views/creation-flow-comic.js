// 漫画创作环节：状态来自已保存的项目、季和章节数据。
window.Views = window.Views || {};
Views.comicCreationFlow = {
  props: ['project', 'seasons', 'chapters', 'seasonId'],
  emits: ['open-step'],
  components: { VueFlow: window.VueFlowCore && window.VueFlowCore.VueFlow },
  template: `
    <section class="project-flow" :aria-label="I18N.t('p.creationFlowTitle')">
      <div class="project-flow-head"><div><strong>{{ I18N.t('p.creationFlowTitle') }}</strong></div><button type="button" class="project-flow-toggle" :aria-expanded="expanded" @click="expanded = !expanded">{{ expanded ? I18N.t('p.flowHide') : I18N.t('p.flowShow') }}</button></div>
      <template v-if="expanded">
      <div class="project-flow-toolbar"><label>{{ I18N.t('p.flowScope') }}
        <select v-model="selectedId"><option v-for="s in seasons" :key="s.id" :value="s.id">{{ s.title || I18N.t('p.season', s.number) }}</option></select>
      </label></div>
      <vue-flow v-if="flowAvailable" :key="String(selectedId)" class="project-flow-canvas" style="height: 220px" :nodes="nodes" :edges="edges" :nodes-draggable="false" :nodes-connectable="false" :elements-selectable="false" :fit-view-on-init="true" :min-zoom="0.15" :max-zoom="2" @node-click="onNodeClick" />
      <div class="project-flow-accessible" :aria-label="I18N.t('p.flowList')"><button v-for="item in items" :key="item.id" type="button" @click="open(item)">{{ item.label }}</button></div>
      </template>
    </section>`,
  setup(props, { emit }) {
    const expanded = ref(true);
    const selectedId = ref((props.seasons || [])[0]?.id || '');
    watch(() => props.seasonId, id => {
      if ((props.seasons || []).some(s => s.id === id)) selectedId.value = id;
    });
    watch(() => props.seasons, list => {
      if (!(list || []).some(s => s.id === selectedId.value)) selectedId.value = (list || [])[0]?.id || '';
    }, { deep: true });
    const season = computed(() => (props.seasons || []).find(s => s.id === selectedId.value));
    const items = computed(() => {
      const t = key => I18N.t(key);
      const state = done => t(done ? 'p.flowDone' : 'p.flowPending');
      const item = (id, key, status) => ({ id, label: t(key) + (status ? ' · ' + status : ''), status });
      const result = [item('project-cover', 'p.creationProjectCover', state(!!props.project?.first_image_url))];
      const s = season.value;
      if (!s) return result;
      const chapters = (props.chapters || []).filter(c => c.season_id === s.id);
      const done = chapters.filter(c => c.status === 'done').length;
      const media = chapters.filter(c => !!(c.media_url || '').trim()).length;
      result.push(item('arc', 'p.seasonArc', state(!!(s.arc || '').trim())));
      result.push(item('chars', 'p.seasonChars', String((s.characters || []).length)));
      result.push(item('cover', 'p.seasonCover', state(!!s.first_image_url)));
      result.push(item('chapters', 'p.tabChapters', String(chapters.length)));
      result.push(item('generate', 'p.creationGenerate', done + '/' + chapters.length));
      result.push(item('preview', 'p.creationPreview', media + '/' + chapters.length));
      result.push(item('export', 'p.tabExport', ''));
      return result;
    });
    const nodes = computed(() => items.value.map((item, i) => ({ id: item.id, position: { x: (i % 4) * 250, y: Math.floor(i / 4) * 90 }, data: { label: item.label } })));
    const edges = computed(() => items.value.slice(1).map((item, i) => ({ id: 'e-' + i, source: items.value[i].id, target: item.id, type: 'smoothstep' })));
    const flowAvailable = !!(window.VueFlowCore && window.VueFlowCore.VueFlow);
    function open(item) { emit('open-step', { target: item.id, seasonId: selectedId.value }); }
    function onNodeClick(event) { const item = items.value.find(x => x.id === event.node.id); if (item) open(item); }
    return { I18N, expanded, selectedId, items, nodes, edges, flowAvailable, open, onNodeClick };
  },
};
