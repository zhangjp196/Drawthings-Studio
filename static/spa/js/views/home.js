// 首页 / 工作台：紧凑标题 + 操作行 + 最近作品（参考 0.2 的简洁布局）。
window.Views = window.Views || {};
Views.home = {
  template: `
    <div class="page">
      <div class="page-head">
        <div class="titles">
          <h1 class="page-title">{{ I18N.t('nav.workspace') }}</h1>
          <p class="page-sub">{{ I18N.t('wb.sub') }}</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-primary" @click="goNew">{{ I18N.t('wb.newProject') }}</button>
        <el-radio-group v-model="newKind" size="small">
          <el-radio-button value="comic">{{ I18N.t('proj.comic') }}</el-radio-button>
          <el-radio-button value="drama">{{ I18N.t('proj.drama') }}</el-radio-button>
        </el-radio-group>
          <router-link to="/micro" class="btn">{{ I18N.t('wb.newMicro') }}</router-link>
          <router-link to="/configs" class="btn">{{ I18N.t('wb.settings') }}</router-link>
        </div>
      </div>
      <section class="section">
        <div class="section-head">
          <h2 class="section-title">{{ I18N.t('wb.recent') }}</h2>
          <router-link to="/projects" class="section-link">{{ I18N.t('home.allProjects') }} <ds-icon name="arrow" /></router-link>
        </div>
          <div v-if="loading" class="loading"><el-skeleton :rows="2" animated /></div>
          <div v-else-if="projects.length" class="card-grid">
            <div v-for="p in projects" :key="p.id" class="pcard" role="button" tabindex="0" @click="open(p)" @keydown.enter.prevent="open(p)" @keydown.space.prevent="open(p)">
              <div class="pcard-media">
                <img v-if="p.first_image_url" :src="p.first_image_url" :alt="p.title || p.origin" loading="lazy" decoding="async">
                <span v-else class="pcard-ph"><ds-icon :name="p.kind === 'comic' ? 'comic' : 'drama'" /></span>
              </div>
              <div class="pcard-body">
                <div class="pcard-title">{{ p.title || p.origin }}</div>
                <div class="pcard-meta">
                  <el-tag size="small" :type="p.kind === 'comic' ? 'primary' : 'success'" effect="light">
                    {{ p.kind === 'comic' ? I18N.t('proj.comic') : I18N.t('proj.drama') }}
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
        const [c, d] = await Promise.all([
          API.get('/api/comics?' + qs),
          API.get('/api/dramas?' + qs),
        ]);
        const all = [...(c.projects || []), ...(d.projects || [])];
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
    function open(p) { router.push(p.kind === 'comic' ? '/comic/' + p.id : '/drama/' + p.id); }
    onMounted(load);
    return { projects, loading, loadErr, newKind, goNew, open, retry };
  },
};
