// studio 壳：v10 布局（左栏 rail + 顶条 strip + 画布 stage + 右 sheet + 沉浸/⌘K）。
// 路由 '/' 进本壳；旧项目页（/novel/:id 等）保留为深链与重活入口。
window.Views = window.Views || {};
Views.studio = {
  components: {
    'studio-rail': Views.studioRail,
    'studio-strip': Views.studioStrip,
    'studio-palette': Views.studioPalette,
    'studio-zen': Views.zenOverlay,
    'studio-sheet': Views.studioSheet,
  },
  template: `
    <div class="studio-shell">
      <studio-rail ref="railRef" :selected="sel.id" @open="openProject" @new="newProject" @tasks="openSheet('tasks')"
        @micro="go('/micro')" @configs="go('/configs')" @theme="cycleTheme" />
      <div class="studio-main">
        <studio-strip v-if="detail" :project="proj" :detail="detail"
          @add-chapter="addChapter" @idea="addIdea" @zen="openZen" @palette="palOpen = true" />
        <canvas-board v-if="detail" ref="board" :chapters="chapters" :ideas="ideas" :seasons="seasons"
          @open="openChapter($event.chapter)" @idea-edit="openIdea($event.idea)" @season-rename="renameSeason" @tidy="tidy"
          @position="savePos" @idea-add="addIdeaAt" @idea-move="moveIdea" @idea-del="delIdea" />
        <div v-else class="studio-blank"><span>{{ I18N.t('sheet.empty') }}</span></div>
      </div>
      <studio-sheet :mode="sheetMode" :ctx="ctx" :chapter="sheetChapter" :idea="sheetIdea" :entry="sheetEntry"
        @close="closeSheet" @mutated="load" />
      <studio-zen v-if="zenChapter" :chapter="zenChapter" @save="saveZen" @close="zenChapter = null" />
      <studio-palette v-if="palOpen" :ctx="ctx" @jump="paletteJump" />
    </div>
  `,
  setup() {
    const url = (line) => ({ novel: '/api/novels', comic: '/api/comics', drama: '/api/dramas' })[line];
    const sel = ref(readSel());
    const detail = ref(null);
    const sheetMode = ref('');
    const sheetChapter = ref(null);
    const sheetIdea = ref(null);
    const sheetEntry = ref(null);
    const zenChapter = ref(null);
    const palOpen = ref(false);
    const board = ref(null);

    const proj = computed(() => (detail.value ? detail.value.project || detail.value : null));
    const chapters = computed(() => (detail.value ? detail.value.chapters || [] : []));
    const ideas = computed(() => (detail.value ? detail.value.ideas || [] : []));
    const seasons = computed(() => (detail.value ? detail.value.seasons || [] : []));
    const projects = ref([]);
    const railRef = ref(null);
    // 打卡联动：load 前后对比各章正文长度，增量累加进左栏打卡（只计已有章，新建章不计）
    const contentKey = (c) => `${c.season_id}:${c.index}`;
    const snapLens = () => {
      const m = {};
      (detail.value ? detail.value.chapters || [] : []).forEach((c) => { m[contentKey(c)] = (c.content || '').length; });
      return m;
    };
    const ctx = computed(() => ({
      line: sel.value.line,
      project: proj.value,
      detail: detail.value,
      projects: projects.value,
    }));

    function readSel() {
      try {
        return JSON.parse(localStorage.getItem('studio.sel') || 'null') || { line: 'novel', id: '' };
      } catch (e) {
        return { line: 'novel', id: '' };
      }
    }
    async function load() {
      if (!sel.value.id) {
        detail.value = null;
        return;
      }
      const before = snapLens();
      try {
        detail.value = await API.get(`${url(sel.value.line)}/${sel.value.id}`);
        let delta = 0;
        (detail.value ? detail.value.chapters || [] : []).forEach((c) => {
          const k = contentKey(c);
          if (k in before) delta += Math.max(0, (c.content || '').length - before[k]);
        });
        if (delta > 0 && railRef.value) railRef.value.addChars(delta);
      } catch (e) {
        detail.value = null;
        ElementPlus.ElMessage.error(e.message);
      }
    }
    async function loadProjects() {
      const lines = [['novel', '/api/novels'], ['comic', '/api/comics'], ['drama', '/api/dramas']];
      const all = [];
      for (const [line, u] of lines) {
        try {
          const r = await API.get(u);
          ((r && r.projects) || []).forEach((p) => all.push({ ...p, kind: line }));
        } catch (e) { /* 单线失败不阻塞壳 */ }
      }
      projects.value = all;
    }
    function go(path) {
      window.router.push(path);
    }
    function openProject(p) {
      sel.value = { line: p.line, id: p.id };
      try {
        localStorage.setItem('studio.sel', JSON.stringify(sel.value));
      } catch (e) { /* 隐私模式忽略 */ }
      closeSheet();
      zenChapter.value = null;
      load();
    }
    function newProject(kind) {
      go('/new/' + kind);
    }
    function cycleTheme() {
      const order = ['light', 'dark', 'system'];
      Theme.set(order[(order.indexOf(Theme.current()) + 1) % order.length]);
    }
    function openSheet(mode, ch, idea, entry) {
      sheetMode.value = mode;
      sheetChapter.value = ch || null;
      sheetIdea.value = idea || null;
      sheetEntry.value = entry || null;
    }
    function closeSheet() {
      sheetMode.value = '';
      sheetChapter.value = null;
      sheetIdea.value = null;
      sheetEntry.value = null;
    }
    function openChapter(ch) {
      openSheet('edit', ch);
    }
    function openIdea(i) {
      openSheet('idea', null, i);
    }
    async function renameSeason(p) {
      try {
        await API.patch(`${url(sel.value.line)}/${sel.value.id}/seasons/${p.season_id}`, { title: p.name });
        await load();
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }
    async function tidy() {
      const jobs = [];
      seasons.value.forEach((s, si) => {
        chapters.value
          .filter((c) => c.season_id === s.id)
          .sort((a, b) => a.index - b.index)
          .forEach((c, ci) => {
            const x = si * 430 + 70;
            const y = ci * 132 + 80;
            if (c.x !== x || c.y !== y) jobs.push(API.post(`${url(sel.value.line)}/${sel.value.id}/chapters/${c.index}/position`, { x, y }));
          });
      });
      try {
        await Promise.all(jobs);
        await load();
        ElementPlus.ElMessage.success(I18N.t('canvas.tidied'));
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }
    async function savePos(p) {
      try {
        await API.post(`${url(sel.value.line)}/${sel.value.id}/chapters/${p.index}/position`, { x: p.x, y: p.y });
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }
    async function addIdea() {
      try {
        const r = await API.post(`${url(sel.value.line)}/${sel.value.id}/ideas`, {
          text: '',
          x: 260 + Math.round(Math.random() * 60),
          y: 180 + Math.round(Math.random() * 60),
        });
        await load();
        openSheet('idea', null, r);
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }
    async function addIdeaAt(i) {
      try {
        await API.post(`${url(sel.value.line)}/${sel.value.id}/ideas`, { text: i.text, x: i.x, y: i.y });
        await load();
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }
    async function moveIdea(p) {
      const it = ideas.value.find((i) => i.id === p.id);
      if (it) {
        it.x = p.x;
        it.y = p.y;
      }
      try {
        await API.post(`${url(sel.value.line)}/${sel.value.id}/ideas/${p.id}/position`, { x: p.x, y: p.y });
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }
    async function delIdea(i) {
      try {
        await API.del(`${url(sel.value.line)}/${sel.value.id}/ideas/${i.id}`);
        await load();
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }
    async function addChapter() {
      if (sel.value.line === 'novel') {
        ElementPlus.ElMessage.info(I18N.t('common.usePlan'));
        return;
      }
      const sid = seasons.value.length ? seasons.value[seasons.value.length - 1].id : '';
      try {
        await API.post(`${url(sel.value.line)}/${sel.value.id}/chapters`, { season_id: sid });
        await load();
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }
    // 章节手改：整季 chapters 按季内序号对账（与项目页同款路由）
    async function saveChapter(ch, patch) {
      const sid = ch.season_id;
      const ord = chapters.value.filter((c) => c.season_id === sid).sort((a, b) => a.index - b.index);
      const pos = ord.findIndex((c) => c.index === ch.index);
      if (pos < 0) return;
      const merged = Object.assign({}, ord[pos], patch);
      const list = ord.map((c, i) =>
        sel.value.line === 'novel'
          ? { title: (i === pos ? merged : c).title || '', summary: (i === pos ? merged : c).summary || '', content: (i === pos ? merged : c).content || '' }
          : { title: (i === pos ? merged : c).title || '', summary: (i === pos ? merged : c).summary || '' },
      );
      try {
        await API.patch(`${url(sel.value.line)}/${sel.value.id}/seasons/${sid}`, { chapters: list });
        await load();
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }
    function openZen() {
      const ch = sheetChapter.value || chapters.value[0] || null;
      if (!ch) {
        ElementPlus.ElMessage.info(I18N.t('sheet.empty'));
        return;
      }
      zenChapter.value = ch;
    }
    async function saveZen(patch) {
      const ch = zenChapter.value;
      zenChapter.value = null;
      if (ch) await saveChapter(ch, patch);
    }
    function paletteJump(j) {
      palOpen.value = false;
      if (j.type === 'project') {
        const p = projects.value.find((x) => x.id === j.id);
        openProject({ line: p ? p.kind : sel.value.line, id: j.id });
        return;
      }
      if (j.type === 'chapter') {
        const ch = chapters.value.find((c) => c.index === j.id);
        if (ch) openSheet('edit', ch);
        return;
      }
      if (j.type === 'idea') {
        const it = ideas.value.find((i) => i.id === j.id);
        if (it) openSheet('idea', null, it);
        return;
      }
      if (j.type === 'entry') {
        const en = (detail.value && detail.value.bible) || [];
        const it = en.find((x) => x.id === j.id);
        if (it) openSheet('bible', null, null, it);
      }
    }
    function onKey(e) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        palOpen.value = !palOpen.value;
        return;
      }
      if (e.key === 'Escape') {
        if (palOpen.value) palOpen.value = false;
        else if (zenChapter.value) zenChapter.value = null;
        else if (sheetMode.value) closeSheet();
      }
    }
    onMounted(() => {
      load();
      loadProjects();
      window.addEventListener('keydown', onKey);
    });
    onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

    return {
      sel, detail, proj, chapters, ideas, seasons, ctx, board, railRef,
      sheetMode, sheetChapter, sheetIdea, sheetEntry, zenChapter, palOpen,
      load, go, openProject, newProject, cycleTheme, openSheet, closeSheet,
      openChapter, openIdea, renameSeason, tidy, savePos, addIdea, addIdeaAt,
      moveIdea, delIdea, addChapter, openZen, saveZen, paletteJump,
    };
  },
};
