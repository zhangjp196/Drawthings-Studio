# 08 · 快捷键与检索面板

## 快捷键表

| 键 | 行为 |
|---|---|
| ⌘K / Ctrl+K | 开检索面板 pal |
| ⌘S / Ctrl+S | 存版本（saveVer 当前章） |
| 滚轮 | 画布平移 |
| ⌘+滚轮 | 画布缩放（clamp 0.3–2.5） |
| ↑ / ↓ | pal 内移动选择 |
| Enter | 执行 pal 选中项 |
| Esc | zen → pal/dlg → sheet 逐层退出 |
| 双击季框 | 改名 |
| 双击灵感卡 | 改写 |

## 检索面板 pal

- 输入即搜：范围 = 当前项目章节标题/正文 + 灵感文本 + 设定集 name/note。
- 结果行：类型前缀（章/灵感/设定）+ 命中片段高亮；Enter 打开对应 sheet（章→edit、灵感→idea、设定→bible）。
- mask 点击关闭 pal/dlg。

## 落地映射

快捷键为全局 keydown 监听（app.js 兜底内）；pal 为全局组件 `Palette`；搜索落地为服务端 `GET /api/{line}/search?q=`（三线各自路由，AGENTS 不合并）。