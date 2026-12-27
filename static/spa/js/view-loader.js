// 按路由懒加载视图脚本（免构建 UMD 约定）：首屏只下载当前路由依赖的视图，
// 其余路由的视图在导航时按依赖顺序注入 <script>（同文件只加载一次）。
// 视图脚本仍通过 <script> 全局注册到 window.Views；路由用 Vue Router 异步组件：
//   component: ViewLoader.component('studio', 'studio')
// 依赖数组顺序 = 视图脚本求值顺序（子组件/被引用组件先加载）。
window.ViewLoader = (function () {
  const BASE = '/static/spa/js/views/';
  const loaded = new Map();   // 文件名 → Promise
  // 路由包：组件名对应视图脚本依赖（含该路由的全部子组件与对话框）
  const BUNDLES = {
    studio: ['studio-rail.js', 'studio-strip.js', 'studio-palette.js', 'studio-zen.js', 'studio-dialog.js',
      'studio-sheet.js', 'studio-canvas.js', 'studio-preview.js', 'studio.js'],
    micro: ['work-loras.js', 'micro-block.js', 'micro-chat.js', 'studio-micro.js'],
    home: ['home.js'],
    projects: ['create-form-comic.js', 'create-form-drama.js', 'create-form-novel.js', 'projects.js'],
    newComic: ['create-form-comic.js', 'new-comic.js'],
    newDrama: ['create-form-drama.js', 'new-drama.js'],
    newNovel: ['create-form-novel.js', 'new-novel.js'],
    projectCompat: ['project.js'],
    projectComic: ['first-image-comic.js', 'season-cover-comic.js', 'chapter-card-comic.js', 'canvas-board.js',
      'chapter-list-comic.js', 'chapter-toolbar-comic.js', 'import-dialog-comic.js', 'plan-dialog-comic.js',
      'gen-dialog-comic.js', 'pdf-dialog-comic.js', 'overlay-dialog-comic.js', 'cover-dialog-comic.js',
      'work-loras.js', 'cfg-dialog-comic.js', 'season-preview-comic.js', 'season-export-comic.js', 'project-comic.js'],
    projectDrama: ['first-image-drama.js', 'season-cover-drama.js', 'chapter-card-drama.js', 'canvas-board.js',
      'chapter-list-drama.js', 'chapter-toolbar-drama.js', 'import-dialog-drama.js', 'plan-dialog-drama.js',
      'gen-dialog-drama.js', 'video-dialog-drama.js', 'overlay-dialog-drama.js', 'cover-dialog-drama.js',
      'work-loras.js', 'cfg-dialog-drama.js', 'season-preview-drama.js', 'season-export-drama.js', 'project-drama.js'],
    projectNovel: ['chapter-card-novel.js', 'canvas-board.js', 'project-novel.js'],
  };
  // 注意：configs.js / top-tabs.js 为 app 外壳覆盖层与全局组件，保留 eager。

  function loadFile(file) {
    if (loaded.has(file)) return loaded.get(file);
    const p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = BASE + file;
      s.async = false; // 保持注入顺序（依赖先行）
      s.onload = () => resolve();
      s.onerror = () => { loaded.delete(file); reject(new Error('视图脚本加载失败：' + file)); };
      (document.head || document.documentElement).appendChild(s);
    });
    loaded.set(file, p);
    return p;
  }

  async function load(bundle) {
    const files = BUNDLES[bundle];
    if (!files) throw new Error('未知视图包：' + bundle);
    // 动态脚本统一 async=false：浏览器并行下载、严格按插入顺序执行，
    // 既满足视图脚本的依赖顺序，也消除逐文件串行等待造成的网络瀑布。
    await Promise.all(files.map((f) => loadFile(f)));
  }

  // 返回 Vue Router 异步组件工厂
  function component(bundle, viewName) {
    return () => load(bundle).then(() => {
      const c = window.Views && window.Views[viewName];
      if (!c) throw new Error('视图未注册：' + viewName + '（bundle ' + bundle + '）');
      return c;
    });
  }

  function prefetch(bundle) {
    if (BUNDLES[bundle]) load(bundle).catch(() => {});
  }

  return { load, component, prefetch, bundles: BUNDLES, _loaded: loaded };
})();
