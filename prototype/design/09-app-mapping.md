# 09 · 落入真实应用映射

## 路由与流水线（三线不合并）

| 线 | 路由 | 流水线 | 前端页面 |
|---|---|---|---|
| comic | /api/comics/* | pipeline_comic.py | project-comic.js / chapter-card-comic / create-form-comic |
| drama | /api/dramas/* | pipeline_drama.py | project-drama.js / chapter-card-drama / create-form-drama |
| novel | /api/novels/* | pipeline_novel.py | project-novel.js / chapter-card-novel / create-form-novel |

drama 文案「片段/集」（i18n `d.*`）；comic/novel「章/季」（`p.*`/novel 自namespace）。共享层只放无关类型基础设施。

## 画布移植

- 新全局组件 `window.Views.CanvasBoard`：接收 chapters/ideas/seasons + view 状态，emit 事件（select/drag/dblclick/tidy）。
- rail / sheet / pal / zen 拆为独立 UMD 组件，挂 `static/spa/js/`。
- 视口状态前端内存即可（不入库）；x/y/versions/review 入库。

## 长任务

生成/大纲/评审/检索重建：路由建 job → `task_manager.spawn` → 立即 `{job_id}`；任务内独立 DB 会话；`services/events.py` 事件名单一来源，前端 `js/events.js` 镜像；消费用 `Tasks.run` + SSE，不绑组件生命周期。

## 迁移（db.py 幂等）

```
chapters ADD x REAL / y REAL
chapters ADD review_score INT / review_comment TEXT
CREATE chapter_versions(id, chapter_id, ts, text)
CREATE canvas_ideas(id, project_id, x, y, text)
CREATE bible_entries(id, project_id, type, name, note)
```

配置（model/endpoint/temp/autoVer）走 config_store / /configs，不引入配置文件。

## API 字段草案

- chapter: id, season_id, index, title, summary, target, content, status, x, y, review_score, review_comment
- version: id, chapter_id, ts, text（ts 存 ISO，前端 fmtT 渲染拟人名）
- idea: id, project_id, x, y, text
- bible: id, project_id, kind, name, note
- search: line 各自 `?q=` 返回 {chapters[], ideas[], bible[]}

## 导出

单章 TXT：`GET .../chapters/{id}/text`；全部：按季→章拼接（对齐 micro text/export 约定）。

## 质量关卡

`ruff format . && ruff check . && pytest` + `node --test tests/*.js`；迁移幂等自测；SSE 断线重连不丢任务。
