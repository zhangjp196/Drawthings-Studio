# 05 · 顶条、悬浮设置与 Sheet 系统

## 顶条 strip（48px）

左：项目标题 + 类型 chip + 目标进度条（daily）。右动作：＋落章 / 灵感卡 / ⌘K / 沉浸。

## 画布悬浮项目设置卡

位置：画布左上 (14,14)，宽 150，z 高于 stage。内容：项目名 + 三按钮：设定集 / 导出 / 删除项目（confirm，删空补兜底项目）。

## Sheet（384px 右侧抽屉）

标题映射：

| mode | 标题 | 内容 |
|---|---|---|
| edit | 章标题 | 标题/摘要/目标输入；textarea 正文；wstats；版式三档+行距+缩进；存版本/版本对比/评审；删除章 |
| tasks | 工单 | 任务列表+状态+停止按钮 |
| export | 导出 · 项目名 | 单章 TXT / 全部 TXT |
| set | 设置 | 模型/写作/界面/数据/关于 五组 |
| micro | 微创作 | 轻量对话浮窗内容 |
| idea | 灵感卡 | 文本编辑+坐标说明 |
| ver | 版本对比 | 两版本 select + diffHtml 高亮 |
| bible | 设定集 | 增删列表（type/name/note） |

## 打开与退出

- `sheet(mode, id?)`：设 S.ui.sheet/ch → renderSheet → 滑入。
- **Esc 栈序**：zen → pal/dlg → sheet。mask 点击只关 pal/dlg。
- 编辑实时同步：流式/保存时同步顶条标题、textarea、wstats。

## 设置面板分组（sheet set）

- 模型：生成模型 select / 端点 input / 温度 range
- 写作：每章目标 / 每日目标 / 自动存版 checkbox
- 界面：夜昼 toggle
- 数据：导出全部 TXT / 重置演示
- 关于：版本说明
`saveSet()` 写 S.cfg（落地存 SQLite）。