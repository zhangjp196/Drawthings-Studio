// 全局顶部 tab 导航：漫画创作 / 视频创作 / 小说创作 走新版 studio 界面；
// 微创作（新版工作台）与 设置（原配置管理页）也并入同一条 tab 栏切换，
// 取代旧侧栏与 studio 左栏里的重复入口，避免新旧双壳叠加。
window.Views = window.Views || {};
Views.topTabs = {
  template: `
    <nav class="st-topnav" aria-label="主导航">
      <span class="st-tn-brand"><img src="/static/spa/brand-icon.svg" alt="" aria-hidden="true" /></span>
      <div class="st-tn-group">
        <button v-for="tb in tabs" :key="tb.id" type="button" class="st-tn" :class="{ 'st-on': active === tb.id }" @click="go(tb)">
          {{ tb.label }}
        </button>
      </div>
      <span class="st-tn-spacer" aria-hidden="true"></span>
      <div class="st-tn-theme" role="group" :aria-label="themeLabel">
        <button v-for="th in themes" :key="th.id" type="button" class="st-tn-theme-btn"
                :class="{ 'st-on': theme === th.id }" :title="th.label" :aria-label="th.label"
                :aria-pressed="theme === th.id" @click="setTheme(th.id)">
          <svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"
               stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path v-for="(d, i) in th.paths" :key="i" :d="d" />
          </svg>
        </button>
      </div>
    </nav>
  `,
  setup() {
    const { computed, ref, onBeforeUnmount } = Vue;
    const StUI = window.StUI;
    const t = StUI.t;
    const route = VueRouter.useRoute();
    const router = window.router;
    const tabs = computed(() => [
      { id: 'comic', label: t('漫画创作', 'Comics') },
      { id: 'drama', label: t('视频创作', 'Videos') },
      { id: 'novel', label: t('小说创作', 'Novels') },
      { id: 'micro', label: t('微创作', 'Micro') },
      { id: 'set', label: t('设置', 'Settings') },
    ]);
    const themeLabel = computed(() => t('外观主题', 'Appearance theme'));
    const themes = computed(() => [
      {
        id: 'light',
        label: t('浅色', 'Light'),
        paths: [
          'M8 5.1a2.9 2.9 0 1 0 0 5.8 2.9 2.9 0 0 0 0-5.8z',
          'M8 1.4v1.5M8 13.1v1.5M1.4 8h1.5M13.1 8h1.5M3.3 3.3l1.1 1.1M11.6 11.6l1.1 1.1M12.7 3.3l-1.1 1.1M4.4 11.6l-1.1 1.1',
        ],
      },
      {
        id: 'system',
        label: t('跟随系统', 'System'),
        paths: ['M2.5 3.2h11v6.6h-11z', 'M6.2 13h3.6M8 9.8V13'],
      },
      {
        id: 'dark',
        label: t('深色', 'Dark'),
        paths: ['M12.9 10.3A5.5 5.5 0 0 1 5.7 3.1a4.8 4.8 0 1 0 7.2 7.2z'],
      },
    ]);
    const initialTheme = window.Theme && typeof Theme.current === 'function' ? Theme.current() : 'system';
    const theme = ref(initialTheme);
    let offTheme = null;
    if (window.Theme && typeof Theme.onChange === 'function') {
      offTheme = Theme.onChange((v) => { theme.value = v; });
    }
    if (typeof onBeforeUnmount === 'function') {
      onBeforeUnmount(() => {
        if (typeof offTheme === 'function') offTheme();
      });
    }
    function setTheme(value) {
      if (window.Theme && typeof Theme.set === 'function') {
        Theme.set(value);
        return;
      }
      theme.value = value;
      document.documentElement.setAttribute('data-theme', value);
      document.documentElement.classList.toggle('dark', value === 'dark');
    }
    // 当前 tab：/micro* → 微创作；/configs → 设置；/ → studio 当前线
    const active = computed(() => {
      const p = (route && route.path) || '/';
      if (p.startsWith('/micro')) return 'micro';
      if (p.startsWith('/configs')) return 'set';
      if (p === '/') return StUI.state.curLine || 'novel';
      return '';
    });
    function go(tb) {
      if (!tb) return;
      if (tb.id === 'micro') { router.push('/micro'); return; }
      if (tb.id === 'set') { window.dispatchEvent(new CustomEvent('st-open-settings')); return; }
      if (((route && route.path) || '/') !== '/') router.push('/');
      // 通知 studio 壳切线（漫画 / 视频 / 小说）
      StUI.state.navLine = { line: tb.id, n: Date.now() };
    }
    return { tabs, active, go, themeLabel, themes, theme, setTheme };
  },
};
