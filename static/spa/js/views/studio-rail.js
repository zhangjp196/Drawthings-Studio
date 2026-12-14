// studio v10 · 左栏（A）：品牌头 + 时段问候、「项目」检索四件套（搜索 / 类型 chip / 排序 / 分页）、
// 「全局」5 个 frow、底部打卡条。视觉唯一依据 prototype/studio-v10.html 的 .rail（236px），
// 样式全部来自 studio.css 的 .st-rail 系列（.st-hd/.st-logo/.st-bt/.st-sec/.st-pfilter/.st-pchips/
// .st-pch/.st-ppager/.st-prow/.st-kt/.st-ft/.st-frow/.st-daily），本组件不新增任何样式。
// 数据：三线各自拉取（AGENTS：漫画 / 短剧刻意分开，仅外壳聚合），合并补 kind 后在前端过滤 / 排序 / 分页。
// 打卡：单一来源 StUI.state.daily（壳与各组件都走 StUI.addDaily）；工单角标：window.Tasks.activeCount()。
window.Views = window.Views || {};

Views.studioRail = {
  props: {
    // 当前项目 id（壳持有选中态，行卡据此高亮 .st-on）
    selected: { type: String, default: '' },
  },
  emits: ['open', 'new', 'tasks', 'micro', 'set', 'theme'],
  template: `
    <aside class="st-rail">
      <div class="st-hd">
        <div class="st-logo">D</div>
        <div class="st-bt">Drawthings</div>
        <span style="margin-left:auto;font-size:11px;color:var(--ink3)">{{ greet }}</span>
      </div>

      <div class="st-sec">{{ t.projects }}</div>
      <div class="st-pfilter">
        <input type="text" :placeholder="t.search" :aria-label="t.search" v-model="f.q" />
        <div class="st-pchips">
          <button type="button" class="st-pch" :class="{ 'st-on': f.kind === 'all' }" @click="pickKind('all')">{{ t.all }}</button>
          <button v-for="k in kinds" :key="k" type="button" class="st-pch" :class="{ 'st-on': f.kind === k }" @click="pickKind(k)">{{ kindLabel(k) }}</button>
        </div>
        <select v-model="f.sort" :aria-label="t.sort">
          <option value="recent">{{ t.recent }}</option>
          <option value="name">{{ t.name }}</option>
          <option value="words">{{ t.words }}</option>
        </select>
      </div>

      <div class="st-plist">
        <div v-for="p in rows" :key="p.kind + ':' + p.id" class="st-prow" :class="{ 'st-on': selected === p.id }" @click="openRow(p)">
          <span class="st-kt" :class="p.kind" :title="kindLabel(p.kind)" @click.stop="toggleKind(p.kind)">{{ kindLabel(p.kind) }}</span>
          <span class="st-t" :title="p.title">{{ rowTitle(p) }}</span>
          <span class="st-w">{{ rowMetric(p) }}</span>
        </div>
        <div v-if="showEmpty" style="padding:10px 12px;color:var(--ink3);font-size:12px">{{ t.empty }}</div>
      </div>

      <div class="st-ppager">
        <button type="button" :disabled="page <= 1" @click="step(-1)">‹</button>
        <span>{{ page }} / {{ pages }}</span>
        <button type="button" :disabled="page >= pages" @click="step(1)">›</button>
      </div>

      <div class="st-sec">{{ t.global }}</div>
      <div class="st-ft">
        <button type="button" class="st-frow" @click="$emit('new')">
          <svg class="ic" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"/></svg>{{ t.newProject }}
        </button>
        <button type="button" class="st-frow" @click="$emit('tasks')">
          <svg class="ic" viewBox="0 0 16 16"><path d="M5 4h9M5 8h9M5 12h9M2.5 4h.01M2.5 8h.01M2.5 12h.01"/></svg>{{ t.tasks }}<span v-if="running" class="st-b">{{ running }}</span>
        </button>
        <button type="button" class="st-frow" @click="$emit('micro')">
          <svg class="ic" viewBox="0 0 16 16"><path d="M13 10a2 2 0 0 1-2 2H6l-3 2.5V12a2 2 0 0 1-1-1.7V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2z"/></svg>{{ t.micro }}
        </button>
        <button type="button" class="st-frow" @click="$emit('set')">
          <svg class="ic" viewBox="0 0 16 16"><circle cx="8" cy="8" r="2.6"/><path d="M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6l1.4 1.4M11 11l1.4 1.4M12.4 3.6L11 5M5 11l-1.4 1.4"/></svg>{{ t.settings }}
        </button>
        <button type="button" class="st-frow" @click="$emit('theme')">
          <svg class="ic" viewBox="0 0 16 16"><path d="M13 9.5A5.5 5.5 0 1 1 6.5 3a4.5 4.5 0 0 0 6.5 6.5z"/></svg>{{ t.theme }}
        </button>
      </div>

      <div class="st-daily">{{ dailyText }}<span class="st-bar"><i :style="{ width: dailyPct + '%' }"></i></span></div>
    </aside>
  `,
  setup(props, { emit }) {
    // 免构建 UMD：Vue 组合式 API 显式从全局解构（与 studio-canvas.js 同款），不依赖 router.js 的 bare 全局
    const { ref, reactive, computed, watch, onMounted } = Vue;
    // 三线并列拉取（漫画 / 短剧刻意分开演进，这里只做展示层聚合，不合并业务）
    const LINES = [
      ['novel', '/api/novels'],
      ['comic', '/api/comics'],
      ['drama', '/api/dramas'],
    ];
    const kinds = ['novel', 'comic', 'drama'];
    const PAGE_SIZE = 10;

    const f = reactive({ q: '', kind: 'all', sort: 'recent', page: 1 });
    const projects = ref([]);
    const loading = ref(true);

    const t = computed(() => ({
      projects: StUI.t('项目', 'Projects'),
      search: StUI.t('搜索项目', 'Search projects'),
      all: StUI.t('全部', 'All'),
      recent: StUI.t('最近', 'Recent'),
      name: StUI.t('名称', 'Name'),
      words: StUI.t('字数', 'Words'),
      sort: StUI.t('排序', 'Sort'),
      empty: StUI.t('无匹配项目', 'No matching projects'),
      global: StUI.t('全局', 'Global'),
      newProject: StUI.t('新建项目', 'New project'),
      tasks: StUI.t('工单', 'Tasks'),
      micro: StUI.t('微创作', 'Micro'),
      settings: StUI.t('设置', 'Settings'),
      theme: StUI.t('夜 / 昼', 'Night / Day'),
      unnamed: StUI.t('未命名', 'Untitled'),
    }));

    const wordCount = (p) => Number((p && p.word_count) || 0);
    const rowTitle = (p) => (p && (p.title || p.origin)) || t.value.unnamed;
    const kindLabel = (k) => StUI.kindLabel(k);
    // 行卡右侧计数按线展示：小说看字数，漫画/短剧看章节（片段）数——字数对它们无意义
    const rowMetric = (p) => {
      if (!p) return '0';
      if (p.kind === 'novel') return wordCount(p).toLocaleString();
      return `${Number(p.chapter_count || 0)} ${StUI.unit(p.kind, 'chapter')}`;
    };
    // 「字数」排序的混合规模键：小说字数，漫画/短剧章节数
    const sortKey = (p) => (p.kind === 'novel' ? wordCount(p) : Number(p.chapter_count || 0));

    // 三线并行；单线失败不拖垮整栏（老项目可能只在一条线上）
    async function load() {
      loading.value = true;
      try {
        const res = await Promise.all(LINES.map(([, u]) => API.get(u + '?size=100&sort=desc').catch(() => null)));
        const all = [];
        res.forEach((r, i) => {
          ((r && r.projects) || []).forEach((p) => all.push({ ...p, kind: p.kind || LINES[i][0] }));
        });
        projects.value = all;
      } catch (e) {
        projects.value = [];
      } finally {
        loading.value = false;
      }
    }

    const list = computed(() => {
      const q = String(f.q || '').trim().toLowerCase();
      let arr = projects.value.filter((p) => f.kind === 'all' || p.kind === f.kind);
      if (q) arr = arr.filter((p) => rowTitle(p).toLowerCase().includes(q));
      arr = arr.slice();
      if (f.sort === 'name') arr.sort((a, b) => rowTitle(a).localeCompare(rowTitle(b), 'zh'));
      else if (f.sort === 'words') arr.sort((a, b) => sortKey(b) - sortKey(a));
      // recent：三线各自 desc 合并后按 updated_at 全局倒序
      else arr.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
      return arr;
    });
    const pages = computed(() => Math.max(1, Math.ceil(list.value.length / PAGE_SIZE)));
    const page = computed(() => Math.min(Math.max(1, f.page), pages.value));
    const rows = computed(() => list.value.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE));
    // 空态只在加载完成后出现（原型：无匹配项目）
    const showEmpty = computed(() => !rows.value.length && !loading.value);

    // 条件变化回第 1 页（排序也回，与原型一致）
    watch(() => [f.q, f.kind, f.sort], () => { f.page = 1; });

    function step(d) {
      f.page = Math.min(Math.max(1, page.value + d), pages.value);
    }
    function pickKind(k) { f.kind = k; }
    // 行卡类型 chip：点当前类型回到「全部」，其余切到该类型（原型行为）
    function toggleKind(k) { f.kind = f.kind === k ? 'all' : k; }
    function openRow(p) { emit('open', { line: p.kind, id: p.id }); }

    // 打卡条：单一来源 StUI.state.daily（chars/streak/goal），目标缺省回落到 cfg.dailyGoal
    const daily = computed(() => StUI.state.daily);
    const dailyGoal = computed(() => Number(daily.value.goal || StUI.state.cfg.dailyGoal) || 1000);
    const dailyPct = computed(() => Math.min(100, Math.round(((daily.value.chars || 0) / dailyGoal.value) * 100)));
    const dailyText = computed(() =>
      StUI.t(
        `今日 +${daily.value.chars || 0} 字 · 连写 ${daily.value.streak || 0} 天`,
        `Today +${daily.value.chars || 0} words · ${daily.value.streak || 0}-day streak`,
      ),
    );
    const greet = computed(() => StUI.greet());

    // 工单角标：Tasks.runningIds 是 Vue.reactive(Set)，computed 内读取 size 即响应式
    const running = computed(() => (window.Tasks && Tasks.activeCount ? Tasks.activeCount() : 0));

    // 兼容壳（studio.js 当前仍调用 railRef.addChars(delta)）：统一记账交给 StUI.addDaily
    function addChars(n) {
      if (StUI && StUI.addDaily) StUI.addDaily(n);
    }

    onMounted(load);

    return {
      f, projects, loading, kinds, t,
      list, pages, page, rows, showEmpty,
      step, pickKind, toggleKind, openRow, kindLabel, wordCount, rowMetric, sortKey, rowTitle,
      daily, dailyGoal, dailyPct, dailyText, greet, running,
      load, reload: load, addChars,
    };
  },
};
