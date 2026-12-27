// 应用入口：桌面侧栏、工具栏、底部状态栏与 ⌘K 命令面板。
// 语言 / 主题由响应式状态原地刷新。
// 全局错误兜底、CS 外链桥接、任务中心挂载保持不变。
(function () {
  // 本地线性图标：继承文字颜色，供普通 Vue 模板直接使用。
  const iconPaths = {
    home: ['M3 10.5 12 3l9 7.5', 'M5.5 9.5V21h13V9.5', 'M9.5 21v-7h5v7'],
    comic: ['M4 4h16v16H4z', 'm4 16 5-5 4 4 2-2 5 5', 'M15.5 8.5h.01'],
    drama: ['M3 8h18v12H3z', 'M3 8V4h18v4', 'm7 4 2 4', 'm14 4 2 4', 'm10 11 5 3-5 3z'],
    quick: ['M12 3 13.8 8.2 19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z', 'M19 15v5', 'M16.5 17.5h5'],
    settings: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M19.4 15a8 8 0 0 0 0-6l1.4-1.1-1.5-2.6-1.8.5a8 8 0 0 0-5.2-3L12 1h-3l-.3 1.8a8 8 0 0 0-3.2 2L3.7 4.3 2.2 6.9 3.6 8a8 8 0 0 0 0 6l-1.4 1.1 1.5 2.6 1.8-.5a8 8 0 0 0 3.2 2L9 21h3l.3-1.8a8 8 0 0 0 5.2-3l1.8.5 1.5-2.6z'],
    search: ['M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z', 'm16 16 4 4'],
    tasks: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7v5l3 2'],
    plus: ['M12 5v14', 'M5 12h14'],
    file: ['M6 3h8l4 4v14H6z', 'M14 3v5h4', 'M9 12h6M9 16h6'],
    light: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4'],
    dark: ['M20 14a8 8 0 0 1-10-10 8 8 0 1 0 10 10z'],
    arrow: ['M5 12h14', 'm14 7 5 5-5 5'],
  };
  iconPaths.image = iconPaths.comic;
  iconPaths.video = iconPaths.drama;
  iconPaths.novel = iconPaths.file;
  iconPaths.sparkle = iconPaths.quick;
  iconPaths.sun = iconPaths.light;
  iconPaths.moon = iconPaths.dark;
  iconPaths.system = iconPaths.settings;
  iconPaths.wrench = ['M14.5 6a5 5 0 0 0-6.3 6.3L3 17.5 6.5 21l5.2-5.2A5 5 0 0 0 18 9.5l-3 3-3.5-3.5z'];
  const dsIcon = {
    props: { name: { type: String, required: true } },
    template: `<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="width:1em;height:1em;display:inline-block;vertical-align:-0.125em;flex:none"><path v-for="(path, i) in paths" :key="i" :d="path" /></svg>`,
    computed: { paths() { return iconPaths[this.name] || []; } },
  };
  const root = {
    template: `
      <el-config-provider :locale="elLocale">
      <div class="ds-shell" :class="{ 'nav-collapsed': navCollapsed, 'studio-mode': studioMode }">
        <aside class="ds-sidebar">
          <router-link to="/" class="ds-brand" title="Drawthings Studio">
            <span class="ds-brand-mark"><img src="/static/spa/brand-icon.svg" alt="" aria-hidden="true" style="display:block;width:100%;height:100%;border-radius:inherit" /></span>
            <span class="ds-brand-text">
              <span class="ds-brand-name">Drawthings Studio</span>
              <span class="ds-brand-tag">LOCAL WORKSTATION</span>
            </span>
          </router-link>

          <nav class="ds-nav">
            <router-link v-for="(n, i) in navs" :key="n.to" :to="n.to" :data-index="String(i + 1).padStart(2, '0')"
                         class="ds-nav-item" :class="{ active: n.match() }" :title="I18N.t(n.key)">
              <span class="ds-nav-ico"><ds-icon :name="n.ico" /></span>
              <span class="ds-nav-label">{{ I18N.t(n.key) }}</span>
            </router-link>
          </nav>
          <button type="button" class="ds-collapse" :title="I18N.t('nav.collapse')" :aria-expanded="!navCollapsed" @click="toggleNav">{{ navCollapsed ? '»' : '«' }}</button>
        </aside>

        <header class="ds-topbar">
          <button v-if="canBack" type="button" class="ds-backbtn" :title="I18N.t('nav.back')" @click="goBack">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
            <span>{{ I18N.t('nav.back') }}</span>
          </button>
          <div class="ds-top-title">{{ pageTitle }}</div>
          <div class="ds-top-actions">
            <button type="button" class="ds-cmd" :title="I18N.t('cmd.search')" @click="cmdOpen = true">
              <ds-icon name="search" /><span>{{ I18N.t('cmd.search') }}</span><span class="ds-cmd-kbd">⌘K</span>
            </button>
            <span class="ds-sep"></span>
            <button v-for="l in langs" :key="l.v" type="button" class="ds-iconbtn"
                    :title="l.label" :aria-label="l.label" :aria-pressed="lang === l.v" :class="{ on: lang === l.v }" @click="I18N.set(l.v)">{{ l.short }}</button>
            <span class="ds-sep"></span>
            <button v-for="t in themes" :key="t.v" type="button" class="ds-iconbtn sym"
                    :title="I18N.t(t.key)" :aria-label="I18N.t(t.key)" :aria-pressed="theme === t.v" :class="{ on: theme === t.v }" @click="Theme.set(t.v)"><ds-icon :name="t.icon" /></button>
          </div>
        </header>

        <div class="ds-body">
          <main class="ds-content">
            <router-view v-slot="{ Component }">
              <transition name="page" mode="out-in">
                <component :is="Component" />
              </transition>
            </router-view>
          </main>
        </div>

        <footer class="ds-statusbar">
          <div class="ds-status-group">
            <span class="ds-status-item"><i class="ds-conn" :class="{ off: !wsOk }"></i>{{ wsOk ? I18N.t('status.online') : I18N.t('status.offline') }}</span>
            <span class="ds-status-dot optional">·</span>
            <span class="ds-status-item optional">{{ pageTitle }}</span>
          </div>
          <div class="ds-status-right">
            <span class="optional">{{ I18N.t('status.local') }}</span>
            <span class="optional">{{ lang.toUpperCase() }}</span>
            <span>v0.4.10</span>
          </div>
        </footer>
      </div>

      <!-- 设置覆盖层：从微创作 / 工作流 / 顶栏 tab 打开都不换页面（复用配置管理组件，隐藏其顶栏） -->
      <div class="st-ovl" v-if="settingsOpen" @click.self="closeSettings">
        <div class="st-ovl-panel" role="dialog" aria-modal="true" ref="settingsOvl" tabindex="-1" @keydown="onOvlKey">
          <button type="button" class="st-ovl-x" :title="I18N.t('common.close', '关闭')" @click="closeSettings" aria-label="close">
            <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>
          </button>
          <configs-page />
        </div>
      </div>

      <div class="ds-cmdk" v-if="cmdOpen" @keydown="onCmdKey">
        <div class="ds-cmdk-mask" @click="cmdOpen = false"></div>
        <div class="ds-cmdk-panel" role="dialog" aria-modal="true">
          <div class="ds-cmdk-head">
            <ds-icon name="search" />
            <input ref="cmdInput" class="ds-cmdk-input" v-model="cmdQuery"
                   :placeholder="I18N.t('cmd.placeholder')" @input="cmdSel = 0">
            <span class="ds-cmdk-kbd">ESC</span>
          </div>
          <div class="ds-cmdk-list">
            <template v-for="(it, i) in filtered" :key="it.to || it.action">
              <div class="ds-cmdk-group" v-if="i === 0 || filtered[i - 1].group !== it.group">{{ it.group }}</div>
              <button type="button" class="ds-cmdk-item" :class="{ sel: i === cmdSel }"
                      @mouseenter="cmdSel = i" @click="cmdGo(it)">
                <span class="ds-cmdk-ico"><ds-icon :name="it.ico" /></span>
                <span>{{ it.label }}</span>
                <span class="ds-cmdk-hint">{{ it.to }}</span>
              </button>
            </template>
            <div class="ds-cmdk-empty" v-if="!filtered.length">{{ I18N.t('cmd.empty') }}</div>
          </div>
          <div class="ds-cmdk-foot"><span>↑ ↓ {{ I18N.t('cmd.nav') }}</span><span>↵ {{ I18N.t('cmd.open') }}</span><span>esc {{ I18N.t('cmd.close') }}</span></div>
        </div>
      </div>
      </el-config-provider>
    `,
    setup() {
      const theme = ref(Theme.current());
      Theme.onChange(v => { theme.value = v; });

      // 侧栏折叠（参考 0.2 的紧凑布局），按浏览器持久化
      const navCollapsed = ref(false);
      try { navCollapsed.value = localStorage.getItem('dsNavCollapsed') === '1'; } catch (e) {}
      function toggleNav() {
        navCollapsed.value = !navCollapsed.value;
        try { localStorage.setItem('dsNavCollapsed', navCollapsed.value ? '1' : '0'); } catch (e) {}
      }

      const path = () => router.currentRoute.value.path;
      function studioMatch(kind) {
        if (path() === '/projects') return (router.currentRoute.value.query.kind || '') === kind;
        return path().startsWith('/' + kind + '/');
      }
      const navs = [
        { to: '/',                    ico: 'home',  key: 'nav.workspace',   match: () => path() === '/' },
        { to: '/projects?kind=comic', ico: 'comic', key: 'nav.studioComic', match: () => studioMatch('comic') },
        { to: '/projects?kind=drama', ico: 'drama', key: 'nav.studioDrama', match: () => studioMatch('drama') },
        { to: '/projects?kind=novel', ico: 'novel', key: 'nav.studioNovel', match: () => studioMatch('novel') },
        { to: '/micro',                ico: 'quick', key: 'nav.quick',       match: () => path().startsWith('/micro') },
        { to: '/configs',              ico: 'settings', key: 'nav.settings',    match: () => path().startsWith('/configs') },
      ];

      // studio 模式：'/' 路由由 studio 壳接管全屏，隐藏外壳侧栏/顶栏
      // studio 模式（含微创作工作台）：外壳 chrome 隐藏，由 studio / studio-micro 接管全屏
      const studioMode = computed(() => path() === '/' || path() === '/micro' || path().startsWith('/micro/') || path().startsWith('/configs'));
      // 顶层导航页（侧栏已直达）不需要返回；其余子页统一在顶栏给「返回」
      const TOP_PATHS = ['/', '/home', '/projects', '/micro', '/configs'];
      const canBack = computed(() => !TOP_PATHS.includes(path()));
      function goBack() {
        const p = path();
        const q = router.currentRoute.value.query || {};
        // 项目详情 → 回所属列表；其余子页 → 回上一级
        if (p.startsWith('/comic/')) return router.push('/projects?kind=comic');
        if (p.startsWith('/drama/')) return router.push('/projects?kind=drama');
        if (p.startsWith('/novel/')) return router.push('/projects?kind=novel');
        if (p.startsWith('/new')) return router.push('/');
        if (p.startsWith('/micro/')) return router.push('/micro');
        if (window.history && window.history.length > 1) router.back();
        else router.push(q.kind ? '/projects?kind=' + q.kind : '/');
      }
      const pageTitle = computed(() => {
        const p = path();
        if (p === '/') return I18N.t('nav.workspace');
        if (p === '/projects') {
          const k = router.currentRoute.value.query.kind;
          if (k === 'comic') return I18N.t('nav.studioComic');
          if (k === 'drama') return I18N.t('nav.studioDrama');
          if (k === 'novel') return I18N.t('nav.studioNovel');
          return I18N.t('nav.studio');
        }
        if (p.startsWith('/comic/')) return I18N.t('nav.studioComic');
        if (p.startsWith('/drama/')) return I18N.t('nav.studioDrama');
        if (p.startsWith('/novel/')) return I18N.t('nav.studioNovel');
        if (p.startsWith('/new')) return I18N.t('nav.newProject');
        if (p.startsWith('/micro')) return I18N.t('nav.quick');
        if (p.startsWith('/configs')) return I18N.t('nav.settings');
        return 'Drawthings Studio';
      });

      // SSE 连接状态：事件驱动（onOpen/onClose 回调即时同步状态栏），不再轮询
      const wsOk = ref(false);
      if (window.SSE) {
        wsOk.value = SSE.connected;
        SSE.onOpen(() => { wsOk.value = true; });
        SSE.onClose(() => { wsOk.value = false; });
      }

      // ---- ⌘K 命令面板 ----
      const cmdOpen = ref(false);
      const cmdQuery = ref('');
      const cmdSel = ref(0);
      const cmdInput = ref(null);
      const cmdItems = computed(() => {
        const g1 = I18N.t('cmd.groupNav'), g2 = I18N.t('cmd.groupCreate'), g3 = I18N.t('cmd.groupSystem');
        return [
          { group: g1, ico: 'home',  label: I18N.t('nav.workspace'),   to: '/' },
          { group: g1, ico: 'comic', label: I18N.t('nav.studioComic'), to: '/projects?kind=comic' },
          { group: g1, ico: 'drama', label: I18N.t('nav.studioDrama'), to: '/projects?kind=drama' },
          { group: g1, ico: 'novel', label: I18N.t('nav.studioNovel'), to: '/projects?kind=novel' },
          { group: g1, ico: 'quick', label: I18N.t('nav.quick'),       to: '/micro' },
          { group: g1, ico: 'settings', label: I18N.t('nav.settings'),    to: '/configs' },
          { group: g2, ico: 'plus', label: I18N.t('proj.newDlgComic'), to: '/new/comic' },
          { group: g2, ico: 'plus', label: I18N.t('proj.newDlgDrama'), to: '/new/drama' },
        ];
      });
      const filtered = computed(() => {
        const q = cmdQuery.value.trim().toLowerCase();
        if (!q) return cmdItems.value;
        return cmdItems.value.filter(it => (it.label + ' ' + (it.to || '')).toLowerCase().includes(q));
      });
      function cmdGo(it) {
        if (!it) return;
        cmdOpen.value = false;
        router.push(it.to);
      }
      function onCmdKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); cmdOpen.value = false; return; }
        if (e.key === 'ArrowDown') { e.preventDefault(); cmdSel.value = Math.min(cmdSel.value + 1, filtered.value.length - 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); cmdSel.value = Math.max(cmdSel.value - 1, 0); }
        else if (e.key === 'Enter') { e.preventDefault(); cmdGo(filtered.value[cmdSel.value]); }
      }
      watch(cmdOpen, (v) => {
        if (v) { cmdQuery.value = ''; cmdSel.value = 0; nextTick(() => { if (cmdInput.value) cmdInput.value.focus(); }); }
      });
      document.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
          if (studioMode.value) return; // studio 壳自带 ⌘K 检索面板
          e.preventDefault();
          cmdOpen.value = !cmdOpen.value;
        }
      });

      const lang = ref(I18N.current());
      I18N.onChange(v => { lang.value = v; });

      // 设置覆盖层：微创作 / 顶栏 tab 等任何位置打开设置都不跳页面
      const settingsOpen = ref(false);
      let settingsSection = '';
      // 打开时记住触发元素，关闭后焦点还回去（键盘无障碍）
      let settingsTrigger = null;
      const settingsOvl = ref(null);
      function openSettings(section) {
        settingsSection = section || '';
        try { settingsTrigger = document.activeElement; } catch (e) { settingsTrigger = null; }
        settingsOpen.value = true;
      }
      function closeSettings() {
        settingsOpen.value = false;
        try { if (settingsTrigger && settingsTrigger.focus) settingsTrigger.focus(); } catch (e) { /* ignore */ }
        settingsTrigger = null;
      }
      // ESC 关闭设置覆盖层 + 打开时把焦点放进面板（便于键盘操作）
      function onOvlKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); closeSettings(); }
      }
      Vue.watch(settingsOpen, v => {
        if (!v) return;
        Vue.nextTick(() => {
          try { const el = settingsOvl.value; if (el) el.focus(); } catch (e) { /* ignore */ }
        });
      });
      if (window.StUI) {
        window.StUI.openSettings = openSettings;
        window.StUI.closeSettings = closeSettings;
      }
      // 全局事件入口（微创作 / studio 等发出 st-open-settings，不再 router.push('/configs')）
      // detail.section: 'llm' | 'dt' → 打开后滚动定位到对应配置分区
      function openSettingsFromEvent(e) {
        settingsSection = (e && e.detail && e.detail.section) || '';
        try { settingsTrigger = document.activeElement; } catch (err) { settingsTrigger = null; }
        settingsOpen.value = true;
      }
      window.addEventListener('st-open-settings', openSettingsFromEvent);
      // 覆盖层挂载后：按 section 定位（面板内滚动由 st-cfg-wrap 承担，不依赖路由 query）
      function jumpSettingsSection() {
        if (!settingsSection) return;
        const id = settingsSection === 'llm' ? 'sec-llm' : settingsSection === 'dt' ? 'sec-dt' : '';
        if (!id) return;
        const el = document.getElementById(id);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      Vue.watch(settingsOpen, v => { if (v) Vue.nextTick(() => setTimeout(jumpSettingsSection, 80)); });
      return {
        I18N, Theme, theme, navs, navCollapsed, toggleNav, pageTitle, wsOk, studioMode,
        settingsOpen, openSettings, closeSettings, settingsOvl, onOvlKey,
        canBack, goBack,
        cmdOpen, cmdQuery, cmdSel, cmdInput, filtered, cmdGo, onCmdKey,
        elLocale: computed(() => (lang.value === 'en' ? window.ElementPlusLocaleEn : window.ElementPlusLocaleZhCn)),
        lang,
        langs: [{ v: 'zh', short: '中', label: '中文' }, { v: 'en', short: 'EN', label: 'English' }],
        themes: [
          { v: 'light', key: 'theme.light', icon: 'light' },
          { v: 'system', key: 'theme.system', icon: 'settings' },
          { v: 'dark', key: 'theme.dark', icon: 'dark' },
        ],
      };
    },
  };

  // 全局错误兜底：任何未捕获的渲染/异步错误都记录并（去重后）提示用户
  const _errSeen = new Map();
  function reportError(err, where) {
    try { console.error('[Drawthings Studio]', where, err); } catch (e) { /* ignore */ }
    try {
      const msg = String((err && (err.message || err)) || 'unknown error').slice(0, 300);
      const now = Date.now();
      if (now - (_errSeen.get(msg) || 0) < 4000) return;
      _errSeen.set(msg, now);
      if (_errSeen.size > 200) _errSeen.clear();
      if (window.ElementPlus && ElementPlus.ElMessage) ElementPlus.ElMessage.error(msg);
    } catch (e) { /* 提示本身失败不影响应用 */ }
  }
  window.addEventListener('unhandledrejection', (e) => reportError(e && e.reason, 'promise'));
  window.addEventListener('error', (e) => {
    if (e && e.error) reportError(e.error, 'window');
  });

  function mount() {
    const app = Vue.createApp(root);
    app.config.globalProperties.I18N = I18N;
    app.config.globalProperties.router = router;
    app.component('top-tabs', Views.topTabs);
    app.component('configs-page', Views.configs);
    app.component('ds-icon', dsIcon);
    Tasks.ensure();
    app.use(ElementPlus, { locale: I18N.isEn() ? window.ElementPlusLocaleEn : window.ElementPlusLocaleZhCn });
    app.use(router);
    app.config.errorHandler = (err) => { reportError(err, 'vue'); };
    app.mount('#app');
    // 移除首屏骨架：等懒加载的当前路由解析并完成首帧渲染后再移除，避免空白间隙
    let bootRemoved = false;
    function dropBoot() {
      if (bootRemoved) return;
      bootRemoved = true;
      Vue.nextTick(() => { const b = document.getElementById('boot'); if (b) b.remove(); });
    }
    if (router && router.isReady) router.isReady().then(dropBoot, dropBoot);
    else Vue.nextTick(dropBoot);
    setTimeout(dropBoot, 6000); // 兜底：懒加载失败时也不让骨架永久遮挡
  }
  mount();

  // CS 桌面客户端：正文里的外部链接交给系统浏览器打开
  document.addEventListener('click', (e) => {
    const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    const href = a.getAttribute('href') || '';
    if (/^https?:\/\//i.test(href) && API.isDesktop()) {
      e.preventDefault();
      API.openExternal(href);
    }
  });
})();
