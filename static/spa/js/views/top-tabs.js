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
    </nav>
  `,
  setup() {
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
    return { tabs, active, go };
  },
};