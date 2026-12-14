# 11 · studio v10 落地实现契约（给并行开发者的硬约束）

目标：浏览器里打开 `/`（studio 壳）后，视觉与交互**逐项对齐** `prototype/studio-v10.html`。
原型是唯一视觉依据；设计文档 `01-visual.md` / `03-canvas.md` / `04-rail.md` / `05-shell.md` 是数值依据。

## 0. 已就绪的公共底座（**只读，不要改**）

| 文件 | 作用 |
|---|---|
| `static/spa/css/studio.css` | v10 全部样式，已从原型逐条移植；类名统一 `st-` 前缀，作用域 `.st-app`。**不要再写新样式**，缺类找我补 |
| `static/spa/js/studio-ui.js` | 全局 `window.StUI`：`t(zh,en)` / `toast` / `state` / `addDaily` / `pushNote` / `fmtT` / `greet` / `words` / `kindLabel` / `unit` / `esc` |
| `static/vendor/vue-flow/*` | Vue Flow 1.48（IIFE，全局 `VueFlowCore`；已打补丁） |
| `static/spa/js/views/studio.js` | 壳：状态层与事件接线（我维护） |
| `static/spa/js/views/studio-canvas.js` | Vue Flow 画布（我维护） |

禁止修改：`studio.css`、`studio-ui.js`、`studio.js`、`studio-canvas.js`、`app.css`、`index.html`、`router.js`、`app.js`、`i18n.js`。

## 1. 通用写法

- 无构建 UMD 组件：`window.Views = window.Views || {}; Views.xxx = { props, emits, template, setup }`。
- 只挂自定义标签用到的局部组件（本项目是**局部注册**，漏了会整页空白）。
- 文案一律 `StUI.t('中文', 'English')`，**不要**往 `i18n.js` 加键。
- 图标沿用原型内联 SVG（`<svg class="ic" viewBox="0 0 16 16">…`），`class="ic"` 已在 studio.css 定义。
- 组件内不做全局键盘监听（⌘K / ⌘S / Esc 分层由壳负责），把一个 `Esc` 关闭回调通过 `emit('close')` 交给壳即可。
- 组件自己拉数据可以（`window.API.get/post/...`），写操作成功后 `emit('mutated')` 让壳刷新。

## 2. 组件契约

### studio-rail（A）`Views.studioRail`
- props：`selected: String`（当前项目 id）
- emits：`open({line,id})`、`new()`、`tasks()`、`micro()`、`set()`、`theme()`
- 数据：自己拉三线 `GET /api/{novels|comics|dramas}?size=100&sort=desc`，合并为 `{id,kind,title,word_count,updated_at}`。
- UI：原型 `.rail` 全量——品牌头（logo/名称 + 右上问候）、「项目」标题、搜索框、4 个 chip（全部/小说/漫画/短剧）、排序 select（最近/名称/字数）、行卡（类型 chip 可点切筛选 + 标题 + 字数）、分页 `‹ 1/1 ›`、空文案「无匹配项目」、「全局」区 5 个 frow（新建项目/工单/微创作/设置/夜·昼）、底部打卡条。
- 打卡：`StUI.state.daily`（`chars/streak/goal`）；工单角标：`window.Tasks.activeCount()`。

### studio-strip（B）`Views.studioStrip`
- props：`project: Object`、`detail: Object`、`line: String`
- emits：`add-chapter`、`add-idea`、`palette`、`zen`、`new`
- UI：原型 `.strip`——项目名 + 类型标记（`StUI.unit(line,'season')+'/'+StUI.unit(line,'chapter')`）+ 目标进度条 + `已写 / 目标 字`（目标取 `StUI.state.cfg.goal`）+ 右侧 4 个图标钮（落一章/灵感卡/检索 ⌘K/沉浸）+ `新建` 主按钮。

### studio-sheet（C）`Views.studioSheet`
- props：`mode: String`（'' | edit | tasks | export | set | micro | idea | ver | bible）、`chapter`、`project`、`line`、`seasons`、`chapters`、`ideas`、`bible`
- emits：`close`、`mutated`、`zen(chapter)`、`gen({chapter, kind})`、`review(chapter)`、`export()`
- 八模式内容严格照原型 `renderSheet()`：edit（wstats/标题/摘要/版式三档+行距+缩进/目标/tbar/正文/acts 一排按钮/评审块/版本列表/备注流）、ver（diff）、idea、bible（列表+编辑）、tasks（`window.Tasks` 列表 + 取消）、export（预览 + TXT/MD 下载）、set（模型/端点/温度、每章目标/每日目标/自动存版本、夜昼、导出全部）、micro（`<micro-chat>` 浮窗）。
- 编辑保存：novel 用 `PATCH /api/novels/{id}/seasons/{sid}` `{chapters:[{title,summary,content}]}`；comic/drama 用 `PATCH /api/{comics|dramas}/{id}/seasons/{sid}` `{chapters:[{title,summary}]}`（正文不入库，漫画/短剧正文在 `edit` 路由，见 `services/api_comic.py` 的 `POST /{id}/edit/{index}`）。
- 版本：`GET /api/{line}/{id}/chapters/{index}/versions`、`POST …/versions/{vid}/restore`。
- 设定集：`GET/POST /api/{line}/{id}/bible`、`POST …/bible/{entry_id}`、`DELETE …/bible/{entry_id}`（字段 `kind/name/note`；后端模型为 `BibleEntry.kind`，组件读 `kind||type` 兼容）。
- 导出：novel `GET /api/novels/{id}/text/export`（TXT）；comic 用 ZIP + PDF 路由；drama 用 ZIP + `GET /api/dramas/{id}/export/video`（合成视频，无 PDF）（`API.download(u)`）。

### studio-zen（D）`Views.studioZen`
- props：`chapter: Object`；emits：`save({title,summary,content})`、`close`
- 原型 `.zen`：大标题输入、摘要输入、正文 textarea、底部 `字数 / 目标 字` + `今日 +N 字` + `Esc 退出`；输入增量走 `StUI.addDaily`。

### studio-palette（D）`Views.studioPalette`
- props：`chapters`、`ideas`、`bible`、`projects`、`line`；emits：`jump({type,id})`、`action(name)`
- 原型 `palItems()`：分组 节点 / 动作 / 全文 / 项目；↑↓ 移动、Enter 执行、空态「无结果」。
- 动作名固定：`add-chapter`、`add-season`、`add-idea`、`gen`、`zen`、`export`、`tasks`、`micro`、`outline`、`tidy`、`bible`、`new`、`fit`。

### studio-dialog（D）`Views.studioDialog`
- props：`kind`（`new` | `note` | `rename` | `confirm`）、`payload`；emits：`done(value)`、`close`
- `new`：三类型按钮 + 标题 + 一句话构思 → `done({kind,title,origin})`；`note`：明日留言 → `done(text)`；`rename`：季改名 → `done(name)`；`confirm`：危险操作 → `done(true)`。
- 遮罩点击关闭；`.st-mask` + `.st-dlg` 组合（原型 `dlg()`）。

## 3. 验证方式（每个组件都要做）

```bash
node --check static/spa/js/views/studio-<x>.js
node --test tests/test_studio_<x>.js      # 自写：模板编译 + emits 声明 + 关键逻辑
```

自测页面（无头 Chrome 截图，能直接看到自己的渲染）：

```bash
mkdir -p /tmp/h-$X && cat > /tmp/h-$X/index.html <<'EOF'
… 引 9333 的 vue + studio.css + studio-ui.js + 你的组件，用假 props 挂载 …
EOF
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new \
  --user-data-dir=/tmp/cp-$X --no-sandbox --disable-crash-reporter --disable-breakpad \
  --hide-scrollbars --window-size=1600,1000 --screenshot=/tmp/shot-$X.png \
  --virtual-time-budget=6000 "file:///tmp/h-$X/index.html"
```

本地服务已在 `http://127.0.0.1:9333`（静态文件实时读取）。可以 `curl` 造数据、验证接口。
