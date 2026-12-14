// 创作外壳 · 左栏（v10 rail）：品牌 + 时段问候、三线路项目检索四件套、全局动作、打卡条。
// 数据：/api/comics、/api/dramas、/api/novels 三线各自拉取（AGENTS：三线不合并，仅外壳聚合）；
// 过滤 / 排序 / 分页（10 条/页）全部在前端 computed 完成，搜索与切换即重置到第 1 页。
window.Views = window.Views || {};

Views.studioRail = {
  props: {
    selected: { type: String, default: '' },    // 外部传入的当前项目 id（行高亮）
    dailyGoal: { type: Number, default: 1000 }, // 每日打卡目标字数（localStorage 持久化）
  },
  emits: ['open', 'new', 'tasks', 'micro', 'configs', 'theme'],
  template: `
    <aside class="ru-rail">
      <div class="ru-hd">
        <span class="ru-logo">D</span>
        <span class="ru-bt">Drawthings</span>
        <span class="ru-greet">{{ greet }}</span>
      </div>
      <div class="ru-filter">
        <input class="ru-q" type="text" :placeholder="I18N.t('rail.search')" v-model="f.q" />
        <div class="ru-chips">
          <button type="button" class="ru-chip" :class="{ on: f.kind === 'all' }" @click="pickKind('all')">{{ I18N.t('rail.all') }}</button>
          <button v-for="k in kinds" :key="k" type="button" class="ru-chip" :class="{ on: f.kind === k }" @click="pickKind(k)">{{ kindLabel(k) }}</button>
        </div>
        <select class="ru-sort" v-model="f.sort">
          <option value="recent">{{ I18N.t('rail.recent') }}</option>
          <option value="name">{{ I18N.t('rail.name') }}</option>
          <option value="words">{{ I18N.t('rail.words') }}</option>
        </select>
      </div>
      <div class="ru-list" v-if="rows.length">
        <div v-for="p in rows" :key="p.id" class="ru-row" :class="{ on: selected === p.id }" @click="open(p)">
          <button type="button" class="ru-kind" :class="p.kind" @click.stop="pickKind(p.kind)">{{ kindLabel(p.kind) }}</button>
          <span class="ru-title">{{ p.title || p.origin || I18N.t('common.unnamed') }}</span>
          <span class="ru-meta">{{ p.chapter_count }} · {{ (p.updated_at || '').slice(0, 10) }}</span>
        </div>
      </div>
      <div class="ru-empty" v-else-if="!loading">{{ I18N.t('proj.empty') }}</div>
      <div class="ru-pager" v-if="totalPages > 1">
        <button type="button" :disabled="f.page <= 1" @click="stepPage(-1)">‹</button>
        <span>{{ f.page }} / {{ totalPages }}</span>
        <button type="button" :disabled="f.page >= totalPages" @click="stepPage(1)">›</button>
      </div>
      <div class="ru-ft">
        <div class="ru-new">
          <button type="button" class="ru-btn" @click="newOpen = !newOpen"><ds-icon name="plus" /><span>{{ I18N.t('rail.new') }}</span></button>
          <div class="ru-menu" v-if="newOpen">
            <button v-for="k in kinds" :key="k" type="button" @click="doNew(k)">{{ kindLabel(k) }}</button>
          </div>
        </div>
        <button type="button" class="ru-btn" @click="$emit('tasks')"><ds-icon name="tasks" /><span>{{ I18N.t('rail.tasks') }}</span></button>
        <button type="button" class="ru-btn" @click="$emit('micro')"><ds-icon name="quick" /><span>{{ I18N.t('rail.micro') }}</span></button>
        <button type="button" class="ru-btn" @click="$emit('configs')"><ds-icon name="settings" /><span>{{ I18N.t('rail.configs') }}</span></button>
        <button type="button" class="ru-btn" @click="$emit('theme')"><ds-icon name="moon" /><span>{{ I18N.t('rail.theme') }}</span></button>
      </div>
      <div class="ru-daily">
        <span class="ru-daily-t">{{ I18N.t('rail.checkin') }} {{ daily.chars }} / {{ daily.goal }}</span>
        <span class="ru-bar"><i :style="{ width: dailyPct + '%' }"></i></span>
      </div>
    </aside>
  `,
  setup(props, { emit }) {
    const LINES = [
      ['comic', '/api/comics'],
      ['drama', '/api/dramas'],
      ['novel', '/api/novels'],
    ];
    const kinds = ['novel', 'comic', 'drama'];
    const f = reactive({ q: '', kind: 'all', sort: 'recent', page: 1 });
    const projects = ref([]);
    const loading = ref(true);
    const loadErr = ref('');
    const selected = ref(props.selected || '');
    const newOpen = ref(false);
    const daily = ref({ date: '', chars: 0, streak: 0, goal: props.dailyGoal });

    const kindLabel = (k) => I18N.t('proj.' + k);
    const wordCount = (p) => Number((p && (p.word_count ?? p.words)) || 0);

    // 按时段问候（无 i18n 键，外壳内双语小字典；I18N.isEn 读取语言 ref，切换语言即刷新）。
    const GREET = {
      zh: ['夜深了，记得休息', '早安，今天也写一点', '下午好，继续写', '晚上好，写一段也好'],
      en: ['Late night — take care', 'Good morning — write a bit', 'Good afternoon — keep writing', 'Good evening — write a line'],
    };
    const greet = computed(() => {
      const h = new Date().getHours();
      const i = h < 6 ? 0 : h < 12 ? 1 : h < 18 ? 2 : 3;
      return (I18N.isEn() ? GREET.en : GREET.zh)[i];
    });

    async function load() {
      loading.value = true;
      loadErr.value = '';
      try {
        const qs = new URLSearchParams({ page: 1, size: 100, sort: 'active' });
        const res = await Promise.all(LINES.map(([, url]) => API.get(url + '?' + qs)));
        const all = [];
        res.forEach((r, i) => {
          ((r && r.projects) || []).forEach((p) => all.push({ ...p, kind: LINES[i][0] }));
        });
        projects.value = all;
      } catch (e) {
        loadErr.value = (e && e.message) || 'error';
        projects.value = [];
      } finally {
        loading.value = false;
      }
    }

    const list = computed(() => {
      const q = String(f.q || '').trim().toLowerCase();
      let arr = projects.value;
      if (f.kind !== 'all') arr = arr.filter((p) => p.kind === f.kind);
      if (q) arr = arr.filter((p) => String(p.title || '').toLowerCase().includes(q));
      arr = arr.slice();
      if (f.sort === 'name') arr.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'zh'));
      else if (f.sort === 'words') arr.sort((a, b) => wordCount(b) - wordCount(a));
      else arr.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
      return arr;
    });
    const totalPages = computed(() => Math.max(1, Math.ceil(list.value.length / 10)));
    const rows = computed(() => {
      const page = Math.min(Math.max(1, f.page), totalPages.value);
      return list.value.slice((page - 1) * 10, page * 10);
    });

    watch(() => [f.q, f.kind, f.sort], () => { f.page = 1; });
    watch(() => props.selected, (v) => { if (v) selected.value = v; });

    function stepPage(d) {
      f.page = Math.min(Math.max(1, f.page + d), totalPages.value);
    }
    function pickKind(k) { f.kind = k; }
    function open(p) {
      selected.value = p.id;
      emit('open', { line: p.kind, id: p.id });
    }
    function doNew(kind) {
      newOpen.value = false;
      emit('new', { kind });
    }

    // 打卡条：当日字数存 localStorage（跨天清零，连续天数 +1）。
    const DAILY_KEY = 'ds-studio-daily';
    function today() {
      const d = new Date();
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    function loadDaily() {
      try {
        const raw = localStorage.getItem(DAILY_KEY);
        if (raw) daily.value = Object.assign({ date: '', chars: 0, streak: 0, goal: props.dailyGoal }, JSON.parse(raw));
      } catch (e) { /* 存储不可用时用默认值 */ }
      if (daily.value.date !== today()) {
        daily.value.date = today();
        daily.value.chars = 0;
        persistDaily();
      }
    }
    function persistDaily() {
      try { localStorage.setItem(DAILY_KEY, JSON.stringify(daily.value)); } catch (e) { /* ignore */ }
    }
    function addChars(n) {
      n = Math.max(0, Number(n) || 0);
      if (!n) return;
      if (daily.value.date !== today()) {
        daily.value.date = today();
        daily.value.chars = n;
        daily.value.streak += 1;
      } else {
        daily.value.chars += n;
      }
      persistDaily();
    }
    const dailyPct = computed(() => Math.min(100, Math.round((daily.value.chars / Math.max(1, daily.value.goal)) * 100)));

    onMounted(() => { load(); loadDaily(); });

    return {
      f, projects, loading, loadErr, selected, newOpen, daily, dailyPct,
      kinds, list, totalPages, rows, greet, kindLabel, wordCount,
      load, stepPage, pickKind, open, doNew, addChars,
    };
  },
};