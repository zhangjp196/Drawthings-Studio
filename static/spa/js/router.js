// 全局路由（history 模式；未知路径由 FastAPI 外壳兜底，路由内重定向到首页）
// 同时把常用 Vue helper / 路由挂到 window，供各视图脚本（无构建的普通 <script>）使用。
// 注意：需在所有视图脚本之后加载（index.html 中顺序已保证），视图组件直接引用。
window.router = VueRouter.createRouter({
  history: VueRouter.createWebHistory(),
  routes: [
    { path: '/', component: ViewLoader.component('studio', 'studio') },
    { path: '/home', component: ViewLoader.component('home', 'home') },
    { path: '/projects', component: ViewLoader.component('projects', 'projects') },
    { path: '/new/comic', component: ViewLoader.component('newComic', 'newComic') },
    { path: '/new/drama', component: ViewLoader.component('newDrama', 'newDrama') },
    { path: '/new/novel', component: ViewLoader.component('newNovel', 'newNovel') },
    { path: '/new', redirect: '/new/comic' },
    // 漫画 / 短剧（视频）/ 小说：完全独立的三套详情页
    { path: '/comic/:id', component: ViewLoader.component('projectComic', 'projectComic'), props: true },
    { path: '/drama/:id', component: ViewLoader.component('projectDrama', 'projectDrama'), props: true },
    { path: '/novel/:id', component: ViewLoader.component('projectNovel', 'projectNovel'), props: true },
    // 旧链接兼容：取类型后重定向到对应独立页
    { path: '/project/:id', component: ViewLoader.component('projectCompat', 'project'), props: true },
    { path: '/configs', component: Views.configs },
    { path: '/micro', component: ViewLoader.component('micro', 'studioMicro') },
    { path: '/micro/:id', component: ViewLoader.component('micro', 'studioMicro'), props: true },
    { path: '/micro/:id/:sid', component: ViewLoader.component('micro', 'studioMicro'), props: true },
    { path: '/playground', redirect: '/micro' },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});

window.ref = Vue.ref;
window.reactive = Vue.reactive;
window.computed = Vue.computed;
window.watch = Vue.watch;
window.onMounted = Vue.onMounted;
window.onBeforeUnmount = Vue.onBeforeUnmount;
window.nextTick = Vue.nextTick;

// 输入防抖：用于搜索框等高频输入，避免每次按键都打后端
window.debounce = (fn, wait = 300) => {
  let timer = null;
  const wrapped = function () {
    const ctx = this, args = arguments;
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(ctx, args), wait);
  };
  // cancel()：组件卸载时调用，否则残留的延时回调会在页面已离开后触发
  // （例如 350ms 后 query 同步跳回 /projects，把用户从别的页面拽走）
  wrapped.cancel = () => { clearTimeout(timer); timer = null; };
  return wrapped;
};
