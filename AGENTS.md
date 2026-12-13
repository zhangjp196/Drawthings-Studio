# AGENTS.md — 开发约定（Drawthings Studio）

本文件是给后续开发者 / AI 助手的硬性约定，请先读再改。

## 项目形态
- 本地单用户应用：FastAPI（JSON API + SSE）+ 免构建 Vue 3 / Element Plus SPA；SQLite + 本地媒体文件。
- 运行形态：BS（浏览器）/ CS（`python client.py`，pywebview 原生窗口）。

## 首要约定：漫画 / 短剧刻意分开，不要合并
- **漫画（comic）与短剧（drama）是两条独立、并行演进的业务线**，刻意保持重复，便于分开开发与维护。
- 以下重复是**设计选择，请勿去重 / 勿抽共享基座 / 勿加 `kind` 分支合并**：
  - 路由：`services/api_comic.py` ↔ `services/api_drama.py`（`/api/comics/*` ↔ `/api/dramas/*`）
  - 流水线：`services/pipeline_comic.py` ↔ `services/pipeline_drama.py`
  - 前端页面：`views/project-comic.js` ↔ `views/project-drama.js`、
    `chapter-card-comic` ↔ `chapter-card-drama`、`create-form-comic` ↔ `create-form-drama`
- **改一条线时，按需在另一条线做对应改动（对称维护）**，而不是合并成一份。
- 可以共享的只有**与类型无关的基础设施**：`api_common`、`events`、`media_files`、
  `capabilities`、`drawthings`、`agent`、`db`、`i18n`、`config_store`、`runtime` 等。
  不要往共享层塞类型特有逻辑。
- 微创作（`/micro`）是第三条独立的轻量线（`services/api_micro.py` + `micro_agent.py`）。
  作品有创作类型 `work_kind`：`visual`（视觉创作：DrawThings 生成工具照常注册）/
  `novel`（小说：纯文字创作，不建 DrawThings 客户端、不注册生成工具、不支持重跑生成，
  全部会话文本可按会话顺序导出 TXT：`GET /api/micro/{work}/text/export`）；
  旧数据无该字段一律按 visual 处理（`norm_work_kind` / `is_novel_work`）。

## 短剧术语（drama 专用）
- 短剧线把「章」称为 **片段（clip）**、把「季」称为 **集（episode）**；漫画线仍用「章 / 季」。
- 仅改**短剧线**的方法名 / 局部标识 / 前端组件与文案；**不改共享层**：
  - 模型 `Season` / `Chapter`、数据库表 `seasons` / `chapters`、列 `season_id`、路由 `/seasons/*`、`/chapters/*`、
    JSON 字段 `season_id` / `index`、任务事件名 `chapter` 等**全部保持不变**（漫画线共用）。
  - `services/pipeline.py` 门面按 `kind` 显式分发（comic 用 章/季 方法名，drama 用 片段/集 方法名），避免耦合。
- 文案：短剧专属字串放在 i18n 的 **`d.*`** 命名空间；漫画继续用 `p.*`，不要改共享 `p.*` 的值去适配短剧。

## 分层
- `main.py` 只做 app 装配、配置/健康检查/SPA 外壳；业务路由在 `services/api_*.py`。
- 业务逻辑在 `services/pipeline_*.py` / `services/micro_agent.py`；不要在路由里写业务。
- 长任务（生图/生视频/规划/评分/对话）一律走**后台任务 + SSE**：路由只创建 job 并
  `task_manager.spawn`，请求立即返回 `{job_id}`；任务用独立 DB 会话，切页/刷新/断线都不中断。
- 事件名以 `services/events.py` 为单一来源，前端镜像 `static/spa/js/events.js`，两处同步修改；
  任务实现用 `services/task_manager.publish` 发事件、`publish_job` 发状态快照（任务中心消费）。

## 数据与配置
- 外部端点（LLM / DrawThings）配置一律在 UI（`/configs`）管理、存 SQLite；**不引入配置文件**。
- 数据库迁移写在 `db.py`（`ALTER TABLE ADD COLUMN` / `create_all`），启动幂等执行。
- 媒体文件存 `data/media/`，数据库只存路径引用。

## 前端
- 免构建：`static/spa/` 下用普通 `<script>` 加载的 UMD 全局组件（`window.Views`），改完即生效。
- 设计系统 v3「Slate」：样式唯一来源 `static/spa/css/app.css`（原 configs.css 已并入删除）；
  外壳为顶部导航 `.app-topbar`/`.app-nav`/`.app-main`（无侧栏/状态栏）。模板只用 app.css 已有类名，
  不发明新类、不硬编码颜色（明暗全靠 `:root`/`html.dark` 令牌）。
- 改视图模板前先看 `tests/test_micro_cfg_tabs.js` 与 `tests/test_project_cfg_tabs.js` 的模板断言
  （`ds-tabbed-dialog`、el-tab-pane 顺序与绑定字段、Vue.compile），改完跑 `node --test tests/*.js`。
- 全局错误兜底在 `js/app.js`；新的长任务请复用 `Tasks.run`（`js/tasks.js`）+ 事件契约，
  不要把任务绑定到请求连接 / 组件生命周期上。

## 打包
- `Drawthings Studio.spec` 是打包唯一依据；改打包参数改 spec，不要用额外 CLI 参数。

## 质量关卡
- 提交前本地跑：`ruff format . && ruff check . && pytest` 以及 `node --test tests/*.js`
  （CI 用同一关卡；format 必须零 diff，lint 零告警）。
- 改依赖后重新生成锁定文件：`requirements.txt` 与 `constraints.txt` 的头部注释各有一条
  再生成命令；CI 用 `-c constraints.txt` 安装，保证与本地/打包环境精确一致。
