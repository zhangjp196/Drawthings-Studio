// studio v10 壳：左栏 rail + 顶条 strip + 画布/成稿预览工作区 + 停靠 sheet + 沉浸/⌘K/弹窗 + toast。
// 数据层：三线统一（novels/comics/dramas），旧项目页保留为深链。
window.Views = window.Views || {};
Views.studio = {
  components: {
    'studio-rail': Views.studioRail,
    'studio-strip': Views.studioStrip,
    'studio-canvas': Views.studioCanvas,
    'studio-preview': Views.studioPreview,
    'studio-sheet': Views.studioSheet,
    'studio-zen': Views.zenOverlay || Views.studioZen,
    'studio-palette': Views.studioPalette,
    'studio-dialog': Views.studioDialog,
  },
  template: `
    <div class="st-app st-studio-app">
      <studio-rail ref="railRef" :selected="sel.id" :kind="sel.line" @open="openProject" @new="newProject" />
      <div class="st-col">
        <studio-strip :project="project" :detail="detail" :line="sel.line" :view="view"
          @new="newProject"
          @add-chapter="addChapter" @palette="palOpen = true" @zen="openZen(null)" @back="goProjects"
          @view="setView" @bible="openSheet('bible')" @export="openPreview" @delete-project="delProject" />
        <div class="st-work">
          <studio-canvas v-show="view !== 'preview'" ref="canvasRef"
            :line="sel.line" :project="project" :chapters="chapters" :seasons="seasons"
            :selected="sheetChapter ? sheetChapter.index : -1"
            @open="openChapter" @season-rename="renameSeason" @move="savePos" @tidy="tidy"
            @add-chapter="addChapter" @outline="outline" />
          <studio-preview v-if="view === 'preview'" :line="sel.line" :project="project"
            :seasons="seasons" :chapters="chapters" @edit="openChapter" />
          <studio-sheet v-if="sheetMode" :mode="sheetMode" :chapter="sheetChapter" :project="project"
            :line="sel.line" :seasons="seasons" :chapters="chapters" :bible="bible"
            @close="closeSheet" @mutated="load" @zen="openZen" @gen="gen" @review="review" />
        </div>
      </div>

      <aside class="st-insp" aria-label="Project inspector">
        <div class="st-insp-hd">
          <span class="st-insp-live"><i></i>{{ StUI.t('实时检查器', 'Live inspector') }}</span>
          <span class="st-insp-code">INSP / 01</span>
        </div>

        <template v-if="project">
          <section class="st-insp-identity">
            <span class="st-insp-kicker">{{ insp.kindLabel }} // ACTIVE</span>
            <h2>{{ project.title || project.origin || StUI.t('未命名项目', 'Untitled project') }}</h2>
            <div class="st-insp-tags">
              <span>{{ insp.lineUnit }}</span>
              <span>{{ String(project.id || '').slice(0, 8) || 'LOCAL' }}</span>
            </div>
          </section>

          <section class="st-insp-block">
            <div class="st-insp-block-hd">
              <span>{{ StUI.t('完成度', 'Completion') }}</span>
              <b>{{ insp.pct }}%</b>
            </div>
            <div class="st-insp-progress"><i :style="{ width: insp.pct + '%' }"></i></div>
            <div class="st-insp-stats">
              <div><b>{{ insp.seasons }}</b><span>{{ StUI.t('季 / 集', 'Seasons') }}</span></div>
              <div><b>{{ insp.chapters }}</b><span>{{ StUI.t('章 / 片段', 'Units') }}</span></div>
              <div><b>{{ insp.done }}</b><span>{{ StUI.t('已完成', 'Done') }}</span></div>
            </div>
          </section>

          <section class="st-insp-block">
            <div class="st-insp-block-hd">
              <span>{{ StUI.t('流水线', 'Pipeline') }}</span>
              <small>LOCAL / 4 STAGE</small>
            </div>
            <div class="st-insp-stages">
              <div v-for="stg in insp.stages" :key="stg.key" class="st-insp-stage" :class="'is-' + stg.state">
                <i></i><span>{{ stg.label }}</span><b>{{ stg.value }}</b>
              </div>
            </div>
          </section>

          <section class="st-insp-block">
            <div class="st-insp-block-hd">
              <span>{{ StUI.t('快捷操作', 'Quick ops') }}</span>
              <small>⌘K</small>
            </div>
            <div class="st-insp-ops">
              <button type="button" @click="openSheet('bible')">{{ StUI.t('设定集', 'Bible') }}</button>
              <button type="button" @click="tidy">{{ StUI.t('自动排布', 'Auto tidy') }}</button>
              <button type="button" @click="openPreview">{{ StUI.t('成稿预览', 'Preview') }}</button>
              <button type="button" @click="openZen(null)">{{ StUI.t('沉浸写作', 'Focus') }}</button>
            </div>
          </section>
        </template>

        <section v-else class="st-insp-empty">
          <span class="st-insp-empty-code">NO PROJECT / 000</span>
          <b>{{ StUI.t('等待选择项目', 'Awaiting project') }}</b>
          <p>{{ StUI.t('从左侧项目索引选择一个作品，或新建项目开始。', 'Choose a project from the explorer or create a new one.') }}</p>
        </section>

        <div class="st-insp-foot">
          <span><i></i> LOCAL / SSE</span>
          <span>v0.4.10</span>
        </div>
      </aside>

      <div v-if="palOpen" class="st-mask st-on" @click="palOpen = false"></div>
      <studio-zen ref="zenRef" v-if="zenChapter" :chapter="zenChapter" @save="saveZen" @close="zenChapter = null" />
      <studio-palette v-if="palOpen" :chapters="chapters" :bible="bible" :projects="projects"
        :line="sel.line" @jump="paletteJump" @action="paletteAction" />
      <studio-dialog v-if="dlg" :kind="dlg.kind" :payload="dlg.payload"
        @done="dlgDone" @close="dlg = null" />

      <div class="st-toasts">
        <div v-for="t in StUI.state.toasts" :key="t.id" class="st-toast" :class="t.cls ? 'st-' + t.cls : ''">{{ t.msg }}</div>
      </div>
    </div>
  `,
  setup() {
    const { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } = Vue;
    const StUI = window.StUI;
    const T = StUI.t;
    const base = (line) => ({ novel: '/api/novels', comic: '/api/comics', drama: '/api/dramas' }[line] || '/api/novels');

    const LINES = ['novel', 'comic', 'drama'];
    const sel = ref(readSel());
    const detail = ref(null);
    const projects = ref([]);
    const sheetMode = ref('');
    const railRef = ref(null);
    const canvasRef = ref(null);
    const zenRef = ref(null);
    const reloadRail = () => { const el = railRef.value; if (el && el.reload) el.reload(); };
    const sheetChapter = ref(null);
    // #preview 深链直接打开成稿预览（分享 / 截图 / 书签）
    const view = ref((typeof location !== 'undefined' && /^#preview/.test(location.hash || '')) ? 'preview' : 'canvas');
    const zenChapter = ref(null);
    const palOpen = ref(false);
    const dlg = ref(null);

    // 顶部 tab 切线：漫画 / 视频 / 小说
    // navLine / sel 都是一层对象（id, line），浅监听足够；去掉 deep 避免每次切线深遍历
    watch(() => StUI.state.navLine, (v) => {
      if (v && v.line && v.line !== sel.value.line) {
        sel.value = { line: v.line, id: '' };
        writeSel();
        detail.value = null;
      }
    });
    watch(() => sel.value && sel.value.line, (line) => { if (line) StUI.state.curLine = line; }, { immediate: true });

    function readQuerySel() {
      try {
        if (typeof location === 'undefined') return null;
        const q = new URLSearchParams(location.search || '');
        const line = q.get('line') || '';
        const id = q.get('project') || '';
        if (LINES.includes(line) && id) return { line, id };
        if (LINES.includes(line)) return { line, id: '' };
      } catch (e) { /* 忽略 */ }
      return null;
    }
    function readSel() {
      // 1) URL 深链优先：/?line=comic&project=xxx（可分享/刷新还原）
      const q = readQuerySel();
      if (q) return q;
      // 2) 本机上次选择兜底
      try {
        const s = JSON.parse(localStorage.getItem('studio.sel') || 'null');
        if (s && LINES.includes(s.line) && s.id) return s;
      } catch (e) { /* 忽略 */ }
      return { line: 'novel', id: '' };
    }
    function writeSel() {
      try { localStorage.setItem('studio.sel', JSON.stringify(sel.value)); } catch (e) { /* 忽略 */ }
      // 同步到 URL：仅 studio 路由（/），保留 hash（#edit= / #preview）
      try {
        const R = window.router;
        if (!R || !R.currentRoute || !R.currentRoute.value) return;
        if (R.currentRoute.value.path !== '/') return;
        const cur = R.currentRoute.value.query || {};
        const next = Object.assign({}, cur);
        next.line = sel.value.line;
        if (sel.value.id) next.project = sel.value.id;
        else delete next.project;
        if (cur.line === next.line && cur.project === next.project) return;
        R.replace({ path: '/', query: next, hash: R.currentRoute.value.hash || (typeof location !== 'undefined' ? location.hash : '') });
      } catch (e) { /* 路由未就绪时忽略 */ }
    }
    // 浏览器前进/后退、外部链接改动 query 时反向同步（仅当前 studio 路由）
    try {
      const R = window.router;
      if (R && R.currentRoute) {
        watch(() => {
          const r = R.currentRoute.value;
          return r && r.path === '/' ? (r.query.line || '') + ':' + (r.query.project || '') : '';
        }, (keyval) => {
          if (!keyval) return;
          const [line, id] = keyval.split(':');
          if (!LINES.includes(line)) return;
          if (sel.value.line === line && sel.value.id === id) return;
          sel.value = { line, id: id || '' };
          detail.value = null;
          if (id) load();
        });
      }
    } catch (e) { /* 路由未就绪时忽略 */ }

    const project = computed(() => (detail.value ? detail.value.project || null : null));
    const chapters = computed(() => (detail.value ? detail.value.chapters || [] : []));
    const seasons = computed(() => (detail.value ? detail.value.seasons || [] : []));
    const bible = computed(() => (detail.value ? detail.value.bible || [] : []));
    const insp = computed(() => {
      const line = sel.value.line || (project.value && project.value.kind) || 'novel';
      const chs = chapters.value || [];
      const done = chs.filter((c) => c.status === 'done').length;
      const words = line === 'novel' ? chs.reduce((sum, c) => sum + String(c.content || '').length, 0) : 0;
      const goal = Number(StUI.state.cfg.goal) || 0;
      const pct = line === 'novel'
        ? (goal ? Math.min(100, Math.round((words / goal) * 100)) : 0)
        : (chs.length ? Math.round((done / chs.length) * 100) : 0);
      const kindLabel = line === 'comic' ? T('漫画线', 'Comic line')
        : line === 'drama' ? T('短剧线', 'Drama line') : T('小说线', 'Novel line');
      const lineUnit = line === 'novel' ? T('章 / 季', 'CH / S')
        : line === 'drama' ? T('集 / 片段', 'EP / CLIP') : T('季 / 章', 'S / CH');
      const hasScore = chs.some((c) => Number(c.score) > 0 || Number(c.review_score) > 0);
      const allDone = chs.length > 0 && done === chs.length;
      const stages = [
        { key: 'outline', label: T('大纲', 'Outline'), state: chs.length ? 'done' : 'idle', value: chs.length ? 'OK' : '--' },
        {
          key: 'create',
          label: line === 'novel' ? T('写作', 'Draft') : T('生成', 'Render'),
          state: done ? (allDone ? 'done' : 'run') : (chs.length ? 'run' : 'idle'),
          value: `${done}/${chs.length}`,
        },
        { key: 'review', label: T('评审', 'Review'), state: hasScore ? 'done' : 'idle', value: hasScore ? 'ON' : '--' },
        { key: 'export', label: T('成稿', 'Export'), state: allDone ? 'run' : 'idle', value: allDone ? 'READY' : '--' },
      ];
      return {
        kindLabel, lineUnit, pct,
        seasons: seasons.value.length, chapters: chs.length, done, words, stages,
      };
    });

    async function loadProjects() {
      const lines = [['novel', '/api/novels'], ['comic', '/api/comics'], ['drama', '/api/dramas']];
      const groups = await Promise.all(lines.map(async ([line, u]) => {
        try {
          // 与左栏共用同一 URL：API 层并发去重 + 8s 短缓存，首屏不再三线各拉两遍。
          const r = await API.get(`${u}?size=100&sort=desc`);
          return ((r && r.projects) || []).map((p) => Object.assign({}, p, { kind: line, line }));
        } catch (e) { return []; }  // 单线失败不阻塞壳
      }));
      projects.value = groups.flat();
    }

    let loadSeq = 0;
    async function load() {
      const line = sel.value.line;
      const id = sel.value.id;
      if (!id) { loadSeq += 1; detail.value = null; return; }
      const seq = ++loadSeq;
      const before = {};
      chapters.value.forEach((c) => { before[c.season_id + ':' + c.index] = (c.content || '').length; });
      try {
        const next = await API.get(`${base(line)}/${id}`);
        // 快速切换项目时旧请求可能后返回：只允许最新选择落地，防数据串项目。
        if (seq !== loadSeq || sel.value.line !== line || sel.value.id !== id) return;
        detail.value = next;
        let delta = 0;
        (detail.value.chapters || []).forEach((c) => {
          const k = c.season_id + ':' + c.index;
          if (k in before) delta += Math.max(0, (c.content || '').length - before[k]);
        });
        if (delta > 0) StUI.addDaily(delta);
        // #edit=<index> 深链：直接打开该章编辑面板
        const em = /^#edit=(\d+)/.exec((typeof location !== 'undefined' && location.hash) || '');
        if (em) {
          const c = (detail.value.chapters || []).find((x) => x.index === Number(em[1]));
          if (c) openChapter(c);
        }
        // 生成中的章：只清理当前项目的过期进度环，保留其他项目仍在后台运行的任务。
        const prefix = `ch:${id}:`;
        Object.keys(StUI.state.gen).forEach((k) => {
          if (!k.startsWith(prefix)) return;
          const idx = +k.slice(prefix.length);
          const c = (detail.value.chapters || []).find((x) => x.index === idx);
          if (!c || (c.status !== 'running' && c.status !== 'gen')) delete StUI.state.gen[k];
        });
      } catch (e) {
        if (seq !== loadSeq || sel.value.line !== line || sel.value.id !== id) return;
        detail.value = null;
        StUI.toast(e.message);
      }
    }

    async function boot() {
      const hadSel = !!sel.value.id;
      await Promise.all([loadProjects(), hadSel ? load() : Promise.resolve()]);
      if (!sel.value.id && projects.value.length) {
        const first = projects.value[0];
        sel.value = { line: first.line, id: first.id };
        writeSel();
        await load();
      }
    }

    function openProject(p) {
      sel.value = { line: p.line || p.kind, id: p.id };
      writeSel();
      closeSheet();
      zenChapter.value = null;
      view.value = 'canvas';
      detail.value = null;
      load();
    }

    // 返回对应业务线列表（漫画/短剧/小说列表页）
    function goProjects() {
      const line = (sel.value && sel.value.line) || 'novel';
      window.router.push(`/projects?kind=${line}`);
    }
    // 微创作走完整列表页（新建作品 / 搜索筛选 / 进入管理 / 删除），不在 studio 小面板里做残血聊天
    function goMicro() {
      closeSheet();
      window.router.push('/micro');
    }
    // 设置保持原样：进入原「配置管理」页（基础配置 / LLM 配置 / DrawThings 配置 / 数据维护）
    function goSettings() {
      closeSheet();
      window.dispatchEvent(new CustomEvent('st-open-settings'));
    }

    // ---- 视图切换 / sheet / zen / palette / dialog ----
    function setView(v) {
      view.value = v === 'preview' ? 'preview' : 'canvas';
      if (view.value === 'preview') sheetMode.value = '';
    }
    function openPreview() { setView('preview'); }

    function openSheet(mode, ch) {
      sheetMode.value = mode;
      sheetChapter.value = ch || sheetChapter.value;
    }
    function closeSheet() { sheetMode.value = ''; sheetChapter.value = null; }
    function openChapter(c) { if (c) { view.value = 'canvas'; sheetChapter.value = c; sheetMode.value = 'edit'; } }

    function openZen(ch) {
      const c = ch || sheetChapter.value || chapters.value[0];
      if (!c) { StUI.toast(T('没有可写的' + StUI.unit(sel.value.line, 'chapter'), 'No chapter to write')); return; }
      zenChapter.value = c;
    }
    async function saveZen(patch) {
      const c = zenChapter.value;
      zenChapter.value = null;
      if (c && patch) await saveChapterText(c, patch);
    }

    function newProject() { dlg.value = { kind: 'new', payload: {} }; }

    async function dlgDone(v) {
      const d = dlg.value;
      dlg.value = null;
      const kind = d && d.kind;
      const payload = (d && d.payload) || {};
      if (kind === 'new' && v) {
        try {
          const r = await API.post(base(v.kind), { title: v.title || T('未命名', 'Untitled'), origin: v.origin || '' });
          await loadProjects();
          reloadRail();
          const id = (r && (r.id || (r.project && r.project.id))) || '';
          if (id) { openProject({ line: v.kind, id }); }
          StUI.toast(T('已创建', 'Created'), 'ok');
        } catch (e) { StUI.toast(e.message); }
      } else if (kind === 'note') {
        StUI.state.tomorrow = v || '';
        StUI.persist();
        StUI.toast(T('已留下', 'Saved'), 'ok');
      } else if (kind === 'rename' && v) {
        if (payload.season) await patchSeason(payload.season.id, { title: v });
      } else if (kind === 'confirm' && v) {
        if (typeof payload.run === 'function') await payload.run();
      }
    }

    // ---- 章节写操作 ----
    async function patchSeason(sid, body) {
      try {
        await API.patch(`${base(sel.value.line)}/${sel.value.id}/seasons/${sid}`, body);
        await load();
      } catch (e) { StUI.toast(e.message); }
    }
    async function saveChapterText(c, patch) {
      const ord = chapters.value.filter((x) => x.season_id === c.season_id).sort((a, b) => a.index - b.index);
      const list = ord.map((x) => {
        const merged = x.index === c.index ? Object.assign({}, x, patch) : x;
        if (sel.value.line === 'novel') {
          return { title: merged.title || '', summary: merged.summary || '', content: merged.content || '' };
        }
        return { title: merged.title || '', summary: merged.summary || '' };
      });
      await patchSeason(c.season_id, { chapters: list });
      if (sel.value.line !== 'novel' && patch.content != null) {
        try {
          await API.post(`${base(sel.value.line)}/${sel.value.id}/edit/${c.index}`,
            { season_id: c.season_id, prompt: patch.content });
          await load();
        } catch (e) { StUI.toast(e.message); }
      }
    }
    async function addChapter() {
      if (!sel.value.id) return;
      const sid = seasons.value.length ? seasons.value[seasons.value.length - 1].id : '';
      try {
        await API.post(`${base(sel.value.line)}/${sel.value.id}/chapters`, { season_id: sid });
        await load();
        StUI.toast(T('已落一笔', 'Chapter added'), 'ok');
      } catch (e) { StUI.toast(e.message); }
    }
    async function savePos(p) {
      try {
        await API.post(`${base(sel.value.line)}/${sel.value.id}/chapters/${p.index}/position`, { x: p.x, y: p.y });
        const c = chapters.value.find((x) => x.index === p.index);
        if (c) { c.x = p.x; c.y = p.y; }
      } catch (e) { StUI.toast(e.message); }
    }
    async function renameSeason(s) {
      dlg.value = { kind: 'rename', payload: { season: s, name: s.title } };
    }
    async function tidy() {
      const jobs = [];
      seasons.value.forEach((s, si) => {
        chapters.value.filter((c) => c.season_id === s.id).sort((a, b) => a.index - b.index)
          .forEach((c, ci) => {
            const x = si * 430 + 70 + Math.floor(ci / 8) * 210;
            const y = (ci % 8) * 132 + 80;
            if (c.x !== x || c.y !== y) {
              jobs.push(API.post(`${base(sel.value.line)}/${sel.value.id}/chapters/${c.index}/position`, { x, y }));
            }
          });
      });
      try {
        await Promise.all(jobs);
        await load();
        StUI.toast(T('已排布', 'Tidied'), 'ok');
      } catch (e) { StUI.toast(e.message); }
    }

    // ---- 大纲 / 生成 / 评审 ----
    async function outline() {
      if (!seasons.value.length) { StUI.toast(T('先建一季', 'Create a season first')); return; }
      const sid = seasons.value[0].id;
      try {
        if (sel.value.line === 'novel') {
          await API.post(`${base('novel')}/${sel.value.id}/action`,
            { step: 'chapters', season_id: sid, count_min: 4, count_max: 6 }, 180000);
          StUI.toast(T('大纲已生成', 'Outline generated'), 'ok');
        } else {
          StUI.toast(T('漫画/短剧请在规划里生成大纲', 'Use the plan dialog for comic / short'), '');
          window.router.push(`/${sel.value.line}/${sel.value.id}`);
          return;
        }
        await load();
      } catch (e) { StUI.toast(e.message); }
    }

    async function gen(payload) {
      const c = payload && payload.chapter;
      if (!c) return;
      const kind = (payload.kind || 'generate');
      const projectId = sel.value.id;
      const line = sel.value.line;
      const key = `ch:${projectId}:${c.index}`;
      StUI.state.gen[key] = 0;
      let pct = 0;
      const timer = setInterval(() => {                     // 无细粒度进度时给个匀速观感
        pct = Math.min(90, pct + 3);
        if (StUI.state.gen[key] != null && StUI.state.gen[key] < 90) StUI.state.gen[key] = pct;
      }, 400);
      try {
        const url = `${base(line)}/${projectId}/tasks`;
        const body = { step: 'generate', season_id: c.season_id, indices: [c.index], mode: kind };
        await window.Tasks.run(url, body, {
          onEvent: (ev) => {
            if (!ev || !ev.data) return;
            const d = ev.data;
            const p = d.pct != null ? d.pct : (d.progress != null ? d.progress : null);
            if (p != null) StUI.state.gen[key] = Math.max(1, Math.min(99, Math.round(p)));
          },
        });
        StUI.toast(T('已成：', 'Done: ') + (c.title || ''), 'ok');
      } catch (e) {
        StUI.toast(e.message);
      } finally {
        clearInterval(timer);
        delete StUI.state.gen[key];
        await load();
      }
    }

    async function review(c) {
      if (!c) return;
      if (sel.value.line === 'novel') { StUI.toast(T('小说线暂无自动评审', 'No auto review on the novel line')); return; }
      try {
        StUI.toast(T('评审中…', 'Reviewing…'));
        await API.post(`${base(sel.value.line)}/${sel.value.id}/chapters/${c.index}/score`, {}, 300000);
        await load();
        StUI.toast(T('评审完成', 'Review done'), 'ok');
      } catch (e) { StUI.toast(e.message); }
    }

    async function delProject() {
      dlg.value = {
        kind: 'confirm',
        payload: {
          title: T('删除项目', 'Delete project'),
          text: T(`删除「${project.value ? project.value.title : ''}」？章节一并丢弃。`,
            'Delete this project and all its chapters?'),
          danger: true,
          run: async () => {
            try {
              await API.post(`${base(sel.value.line)}/${sel.value.id}/delete`, {});
              await loadProjects();
              reloadRail();
              const first = projects.value[0];
              if (first) { openProject(first); } else { sel.value = { line: 'novel', id: '' }; detail.value = null; }
              StUI.toast(T('已删除', 'Deleted'), 'ok');
            } catch (e) { StUI.toast(e.message); }
          },
        },
      };
    }

    // ---- ⌘K / 动作分发 ----
    function paletteJump(j) {
      palOpen.value = false;
      if (!j) return;
      if (j.type === 'project') {
        const p = projects.value.find((x) => x.id === j.id);
        if (p) openProject(p);
      } else if (j.type === 'chapter') {
        const c = chapters.value.find((x) => x.index === j.id);
        if (c) openChapter(c);
      } else if (j.type === 'entry') {
        sheetMode.value = 'bible';
      }
    }
    function paletteAction(name) {
      palOpen.value = false;
      const map = {
        'add-chapter': addChapter, outline, tidy, zen: () => openZen(null),
        export: openPreview, micro: goMicro,
        bible: () => openSheet('bible'), new: newProject, gen: () => openSheet('edit', sheetChapter.value || chapters.value[0]),
        'add-season': addSeason,
        fit: () => { const c = canvasRef.value; if (c && c.fit) c.fit(); },
      };
      const fn = map[name];
      if (fn) fn();
    }
    async function addSeason() {
      try {
        await API.post(`${base(sel.value.line)}/${sel.value.id}/seasons`, {});
        await load();
      } catch (e) { StUI.toast(e.message); }
    }

    function onKey(e) {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); palOpen.value = !palOpen.value; return; }
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        const c = sheetChapter.value || chapters.value[0];
        if (c) saveVersion(c);
        return;
      }
      if (e.key === 'Escape') {
        if (zenChapter.value) { if (zenRef.value && zenRef.value.save) zenRef.value.save(); zenChapter.value = null; }
        else if (palOpen.value) palOpen.value = false;
        else if (dlg.value) dlg.value = null;
        else if (sheetMode.value) closeSheet();
      }
    }
    async function saveVersion(c) {
      try {
        await API.post(`${base(sel.value.line)}/${sel.value.id}/chapters/${c.index}/versions`,
          { text: c.content || '' });
        StUI.toast(T('已存版本', 'Version saved'), 'ok');
      } catch (e) { StUI.toast(e.message); }
    }

    onMounted(() => { boot(); window.addEventListener('keydown', onKey); });
    onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

    return {
      StUI, sel, detail, project, chapters, seasons, bible, projects, insp,
      sheetMode, sheetChapter, zenChapter, palOpen, dlg, view,
      railRef, canvasRef, zenRef,
      load, openProject, newProject, goProjects, goMicro, goSettings, setView, openPreview, openSheet, closeSheet, openChapter,
      openZen, saveZen, dlgDone, addChapter, savePos, renameSeason, tidy,
      outline, gen, review, delProject, paletteJump, paletteAction, saveVersion,
    };
  },
};
