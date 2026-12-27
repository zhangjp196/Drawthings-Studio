// 创作中心：列表（筛选/分页/缩略图）+ 新建弹框 + 重命名 + 删除
window.Views = window.Views || {};
Views.projects = {
  components: { 'create-form-comic': Views.createFormComic, 'create-form-drama': Views.createFormDrama, 'create-form-novel': Views.createFormNovel },
  template: `
    <div class="page proj-page">
      <div class="proj-console">
        <aside class="proj-query">
          <div class="pq-head">
            <span class="pq-code"><i></i>PROJECT MATRIX / {{ f.kind.toUpperCase() }}</span>
            <h1>{{ kindTitle }}</h1>
            <p class="ds-page-sub">{{ I18N.t('proj.total', total) }}</p>
          </div>

          <div class="pq-block">
            <div class="pq-label">TYPE / 03</div>
            <div class="pq-types">
              <button type="button" class="pq-type" :class="{ on: f.kind === 'comic' }" @click="switchKind('comic')">
                <ds-icon name="image" /><span>{{ I18N.t('nav.studioComic') }}</span><i>01</i>
              </button>
              <button type="button" class="pq-type" :class="{ on: f.kind === 'drama' }" @click="switchKind('drama')">
                <ds-icon name="video" /><span>{{ I18N.t('nav.studioDrama') }}</span><i>02</i>
              </button>
              <button type="button" class="pq-type" :class="{ on: f.kind === 'novel' }" @click="switchKind('novel')">
                <ds-icon name="novel" /><span>{{ I18N.t('nav.studioNovel') }}</span><i>03</i>
              </button>
            </div>
          </div>

          <div class="pq-block pq-filters">
            <div class="pq-label">QUERY / FILTER</div>
            <el-input v-model="f.q" :placeholder="I18N.t('proj.searchPh')" clearable
                      @input="onSearch" @keyup.enter="apply" @clear="apply" />
            <div class="pq-pair">
              <el-select v-model="f.status" :placeholder="I18N.t('proj.status')" clearable @change="apply">
                <el-option :label="I18N.t('proj.all')" value="" />
                <el-option v-for="(v, k) in statusLabels" :key="k" :label="v" :value="k" />
              </el-select>
              <el-select v-model="f.sort" @change="apply">
                <el-option :label="I18N.t('proj.sortNew')" value="desc" />
                <el-option :label="I18N.t('proj.sortOld')" value="asc" />
                <el-option :label="I18N.t('proj.sortActive')" value="active" />
                <el-option :label="I18N.t('proj.sortName')" value="name" />
                <el-option :label="I18N.t('proj.sortWords')" value="words" />
              </el-select>
            </div>
            <div class="pq-pair">
              <el-select v-model="f.size" @change="apply">
                <el-option v-for="n in [10, 20, 50]" :key="n" :label="I18N.t('proj.perPage', n)" :value="n" />
              </el-select>
              <el-button @click="reset">{{ I18N.t('proj.reset') }}</el-button>
            </div>
          </div>

          <el-button type="primary" class="pq-new" @click="openNew">{{ I18N.t('wb.newProject') }}</el-button>
          <div class="pq-foot">
            <span>RESULT PAGE</span>
            <b>{{ f.page }} / {{ totalPages }}</b>
          </div>
        </aside>

        <section class="proj-results">
          <header class="proj-results-hd">
            <div>
              <span class="pr-code"><i></i>ASSET GRID / {{ f.kind.toUpperCase() }}</span>
              <h2>{{ kindTitle }}</h2>
            </div>
            <div class="pr-meta">{{ I18N.t('proj.total', total) }}</div>
          </header>

          <div class="proj-grid" v-if="rows.length">
            <article class="proj-card" v-for="(row, idx) in rows" :key="row.id" @click="open(row)">
              <div class="pc-thumb">
                <span class="pc-index">{{ String((f.page - 1) * f.size + idx + 1).padStart(2, '0') }}</span>
                <img v-if="row.first_image_url" :src="row.first_image_url" :alt="row.title || ''"
                     loading="lazy" decoding="async">
                <span v-else class="pc-ph"><ds-icon :name="kindIcon(row.kind)" /></span>
              </div>
              <div class="pc-body">
                <div class="pc-tags">
                  <el-tag size="small" :type="kindTag(row.kind)" effect="light">
                    {{ kindLabel(row.kind) }}
                  </el-tag>
                  <el-tag size="small" :type="statusTag(row.status)" effect="light">{{ statusLabels[row.status] || row.status }}</el-tag>
                </div>
                <div class="pc-title">{{ row.title || row.origin }}</div>
                <div class="pc-meta muted">
                  <span>CH / {{ row.chapter_count }}</span>
                  <span>{{ (row.updated_at || '').slice(0, 10) }}</span>
                </div>
                <div class="pc-actions" @click.stop>
                  <el-button size="small" @click="askRename(row)">{{ I18N.t('proj.rename') }}</el-button>
                  <el-popconfirm :title="I18N.t('proj.delConfirm')" @confirm="del(row)">
                    <template #reference><el-button size="small" type="danger" plain>{{ I18N.t('proj.delete') }}</el-button></template>
                  </el-popconfirm>
                </div>
              </div>
            </article>
          </div>
          <el-empty v-else :description="I18N.t('proj.empty')" />

          <el-pagination v-if="totalPages > 1" class="pager" background layout="prev, pager, next" :total="total" :page-size="f.size" :current-page="f.page" @current-change="p => { f.page = p; load(); }" />
        </section>
      </div>

      <!-- 新建弹框：漫画 / 短剧完全分开，各自独立组件 -->
      <el-dialog v-model="newComicDlg" :title="I18N.t('proj.newDlgComic')" width="560px">
        <create-form-comic @created="created" />
      </el-dialog>
      <el-dialog v-model="newDramaDlg" :title="I18N.t('proj.newDlgDrama')" width="560px">
        <create-form-drama @created="created" />
      </el-dialog>
      <el-dialog v-model="newNovelDlg" :title="I18N.t('proj.newDlgNovel')" width="560px">
        <create-form-novel @created="created" />
      </el-dialog>

      <el-dialog v-model="renameDlg" :title="I18N.t('proj.renameDlg')" width="440px">
        <el-input v-model="renameTitle" :placeholder="I18N.t('proj.newTitlePh')" maxlength="200" />
        <template #footer>
          <el-button @click="renameDlg = false">{{ I18N.t('common.cancel') }}</el-button>
          <el-button type="primary" :loading="busy" @click="doRename">{{ I18N.t('common.save') }}</el-button>
        </template>
      </el-dialog>
    </div>
  `,
  setup() {
    const statusLabels = computed(() => {
      const t = I18N.t;
      return {
        planning: t('proj.status.planning'),
        chaptered: t('proj.status.chaptered'),
      };
    });
    const statusTag = (s) => (s === 'planning' ? 'info' : 'primary');
    const KINDS = ['comic', 'drama', 'novel'];
    const apiNs = (k) => (k === 'novel' ? 'novels' : k === 'drama' ? 'dramas' : 'comics');
    const kindIcon = (k) => (k === 'novel' ? 'novel' : k === 'comic' ? 'image' : 'video');
    const kindTag = (k) => (k === 'novel' ? 'warning' : k === 'comic' ? 'primary' : 'success');
    const kindLabel = (k) => I18N.t(k === 'novel' ? 'proj.novel' : k === 'comic' ? 'proj.comic' : 'proj.drama');
    const f = reactive({ page: 1, size: 10, q: '', kind: (KINDS.includes(router.currentRoute.value.query.kind) ? router.currentRoute.value.query.kind : 'comic'), status: '', sort: 'desc' });
    // 页标题随类型筛选变化：漫画创作 / 视频创作 / 创作中心（全部）
    const kindTitle = computed(() =>
      f.kind === 'comic' ? I18N.t('nav.studioComic')
        : f.kind === 'drama' ? I18N.t('nav.studioDrama')
        : f.kind === 'novel' ? I18N.t('nav.studioNovel')
        : I18N.t('proj.title'));
    // 新建弹框：漫画 / 短剧 / 小说各一个独立弹框（各自组件）；类型跟随页面类型筛选，未筛选默认漫画
    const newComicDlg = ref(false);
    const newDramaDlg = ref(false);
    const newNovelDlg = ref(false);
    function openNew() {
      if (f.kind === 'novel') newNovelDlg.value = true;
      else if (f.kind === 'drama') newDramaDlg.value = true;
      else newComicDlg.value = true;
    }
    const rows = ref([]);
    const total = ref(0);
    const totalPages = ref(1);
    const renameDlg = ref(false);
    const renameTitle = ref('');
    const renameId = ref('');
    const renameKind = ref('comic');
    const busy = ref(false);

    let loadSeq = 0;   // 兜住「旧响应后到覆盖新状态」：只有最新一次 load 的响应才能写状态
    async function load() {
      const my = ++loadSeq;
      try {
        // 创作中心按类型分开：漫画走 /api/comics、短剧走 /api/dramas、小说走 /api/novels
        const data = await API.get(`/api/${apiNs(f.kind)}?` + new URLSearchParams({
          page: f.page, size: f.size, q: f.q, status: f.status, sort: f.sort,
        }));
        if (my !== loadSeq) return;   // 期间又有新的 load：本响应用于更早的一次
        rows.value = data.projects;
        total.value = data.total;
        totalPages.value = data.total_pages;
      } catch (e) {
        if (my !== loadSeq) return;
        ElementPlus.ElMessage.error(e.message);
      }
    }
    function apply() { f.page = 1; syncKindQuery(); load(); }
    // 页面内类型切换（漫画 / 视频）：与顶部导航一致，切换后同步 URL 便于刷新恢复
    function switchKind(k) {
      if (f.kind === k) return;
      f.kind = k;
      f.page = 1;
      syncKindQuery();
      load();
    }
    // 类型筛选同步到 URL（?kind=）：侧边栏「漫画/视频创作」高亮与刷新后恢复依赖它
    function syncKindQuery() {
      const cur = router.currentRoute.value.query.kind || '';
      if (cur !== (f.kind || '')) {
        router.replace({ path: '/projects', query: f.kind ? { kind: f.kind } : {} });
      }
    }
    // 同页点击侧边栏「漫画/视频创作」：URL 变化时同步筛选（不重建组件）
    watch(() => router.currentRoute.value.query.kind, (k) => {
      k = KINDS.includes(k) ? k : 'comic';
      if (k !== f.kind) { f.kind = k; f.page = 1; load(); }
    });
    const onSearch = debounce(apply, 350);
    onBeforeUnmount(() => onSearch.cancel());   // 卸载后不再触发 query 同步跳转
    function reset() {
      Object.assign(f, { page: 1, size: 10, q: '', status: '', sort: 'desc' });
      syncKindQuery();
      load();
    }

    function open(row) {
      if (row.kind === 'novel') return router.push('/novel/' + row.id);
      router.push(row.kind === 'comic' ? '/comic/' + row.id : '/drama/' + row.id);
    }
    function askRename(row) {
      renameId.value = row.id;
      renameKind.value = row.kind;
      renameTitle.value = row.title || row.origin;
      renameDlg.value = true;
    }
    async function doRename() {
      busy.value = true;
      try {
        await API.post(`/api/${apiNs(renameKind.value)}/` + renameId.value + '/rename', { title: renameTitle.value });
        renameDlg.value = false;
        ElementPlus.ElMessage.success(I18N.t('proj.msgRenamed'));
        load();
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      } finally {
        busy.value = false;
      }
    }
    async function del(row) {
      try {
        await API.post(`/api/${apiNs(row.kind)}/` + row.id + '/delete');
        ElementPlus.ElMessage.success(I18N.t('proj.msgDeleted'));
        if (rows.value.length === 1 && f.page > 1) f.page--;
        load();
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }
    function created(id, kind) {
      newComicDlg.value = false;
      newDramaDlg.value = false;
      newNovelDlg.value = false;
      router.push((kind === 'novel' ? '/novel/' : kind === 'comic' ? '/comic/' : '/drama/') + id);
    }

    // 创作中心按类型分开：无参进入时默认漫画，并把 ?kind= 写进 URL
    onMounted(() => { syncKindQuery(); load(); });
    return {
      f, kindTitle, rows, total, totalPages, statusLabels, statusTag,
      newComicDlg, newDramaDlg, openNew, renameDlg, renameTitle, busy,
      newNovelDlg, kindIcon, kindTag, kindLabel,
      load, apply, switchKind, onSearch, reset, open, askRename, doRename, del, created,
    };
  },
};
