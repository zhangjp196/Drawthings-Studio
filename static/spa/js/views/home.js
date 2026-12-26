// 首页 / 工作台：紧凑标题 + 操作行 + 最近作品（参考 0.2 的简洁布局）。
window.Views = window.Views || {};
Views.home = {
  template: `
    <div class="page home-page">
      <div class="wb-head">
        <h1>{{ I18N.t('nav.workspace') }}</h1>
        <p class="muted">{{ I18N.t('wb.sub') }}</p>
      </div>
      <div class="wb-actions">
        <button type="button" class="wb-action primary" @click="goNew">{{ I18N.t('wb.newProject') }}</button>
        <el-radio-group v-model="newKind" size="small">
          <el-radio-button value="comic">{{ I18N.t('proj.comic') }}</el-radio-button>
          <el-radio-button value="drama">{{ I18N.t('proj.drama') }}</el-radio-button>
          <el-radio-button value="novel">{{ I18N.t('proj.novel') }}</el-radio-button>
        </el-radio-group>
        <router-link to="/micro" class="wb-action">{{ I18N.t('wb.newMicro') }}</router-link>
        <button type="button" class="wb-action" @click="window.dispatchEvent(new CustomEvent('st-open-settings'))">{{ I18N.t('wb.settings') }}</button>
      </div>
        <section class="ds-section">
          <div class="ds-section-head">
            <h2 class="ds-section-title">{{ I18N.t('wb.recent') }}</h2>
            <router-link to="/projects" class="ds-section-link">{{ I18N.t('home.allProjects') }} <ds-icon name="arrow" /></router-link>
          </div>
          <div v-if="loading" class="loading"><el-skeleton :rows="2" animated /></div>
          <div v-else-if="projects.length" class="ds-grid">
            <div v-for="p in projects" :key="p.id" class="ds-card" role="button" tabindex="0" @click="open(p)" @keydown.enter.prevent="open(p)" @keydown.space.prevent="open(p)">
              <div class="ds-card-media">
                <img v-if="p.first_image_url" :src="p.first_image_url" :alt="p.title || p.origin" loading="lazy" decoding="async">
                <span v-else class="ds-card-ph"><ds-icon :name="kindIcon(p.kind)" /></span>
              </div>
              <div class="ds-card-body">
                <div class="ds-card-title">{{ p.title || p.origin }}</div>
                <div class="ds-card-meta">
                  <el-tag size="small" :type="kindTag(p.kind)" effect="light">
                    {{ kindLabel(p.kind) }}
                  </el-tag>
                  <span>{{ p.chapter_count }} · {{ (p.updated_at || '').slice(0, 10) }}</span>
                </div>
              </div>
            </div>
          </div>
          <el-empty v-else-if="loadErr" :image-size="80">
            <template #default>
              <p class="muted small mb8">{{ I18N.t('wb.loadFail') }}</p>
              <el-button size="small" type="primary" plain @click="retry">{{ I18N.t('wb.retry') }}</el-button>
            </template>
          </el-empty>
          <el-empty v-else :description="I18N.t('wb.empty')" :image-size="80" />
        </section>

      </div>
    </div>
  `,
  setup() {
    const projects = ref([]);
    const loading = ref(true);
    const newKind = ref('comic');
    const loadErr = ref('');
    function goNew() { router.push('/new/' + newKind.value); }
    async function load() {
      loading.value = true;
      loadErr.value = '';
      try {
        const qs = new URLSearchParams({ page: 1, size: 6, sort: 'active' });
        const [c, d, n] = await Promise.all([
          API.get('/api/comics?' + qs),
          API.get('/api/dramas?' + qs),
          API.get('/api/novels?' + qs),
        ]);
        const all = [...(c.projects || []), ...(d.projects || []), ...(n.projects || [])];
        all.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
        projects.value = all.slice(0, 6);
      } catch (e) {
        loadErr.value = e.message || 'error';
        projects.value = [];
      } finally {
        loading.value = false;
      }
    }
    function retry() { load(); }
    function open(p) {
      if (p.kind === 'novel') return router.push('/novel/' + p.id);
      router.push(p.kind === 'comic' ? '/comic/' + p.id : '/drama/' + p.id);
    }
    const kindIcon = (k) => (k === 'novel' ? 'novel' : k === 'comic' ? 'comic' : 'drama');
    const kindTag = (k) => (k === 'novel' ? 'warning' : k === 'comic' ? 'primary' : 'success');
    const kindLabel = (k) => I18N.t(k === 'novel' ? 'proj.novel' : k === 'comic' ? 'proj.comic' : 'proj.drama');
    onMounted(load);
    return { projects, loading, loadErr, newKind, goNew, open, retry, kindIcon, kindTag, kindLabel };
  },
};
