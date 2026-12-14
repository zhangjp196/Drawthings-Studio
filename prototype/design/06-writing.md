# 06 · 写作能力规格

## 编辑器（sheet edit）

- 输入：标题 / 摘要 / 目标字数 / 正文 textarea。
- 版式：字体三档（宋/黑/等宽）+ 行距（1.6/1.8/2.0）+ 首行缩进开关；仅影响预览排版。
- 统计 wstats：字数 / 目标百分比 / 预估阅读时长（按 300 字/分）。
- 删除章：confirm 后移除（versions 级联）。

## 版本

- 命名 `fmtT()`：夜稿(<6) / 晨稿(<12) / 午稿(<18) / 晚稿(其余) + `HH:MM`。
- 存版：⌘S 或按钮 → push {t, text}。
- 自动存版：S.cfg.autoVer 开时流式基线自动 push。
- 对比：ver 模式两 select + `diffHtml(old,new)` 增删高亮（按行/词简单 diff）。

## 一键大纲 OUTLINE

四段池：开场·雾港 / 异常·第七封信 / 证词·邮差 / 真相·退潮（示例池；落地为模型生成，池仅 demo）。按项目落章并入当前季。

## 章节评审 review

`score = min(95, 58 + len%38)`；评语池按 `len%3` 取三条之一；写 c.review + toast。落地替换为模型评审任务（task_manager + SSE）。

## 场景模板

预设段落（对话/环境/动作起手）插入正文光标处。

## 沉浸 zen

全屏单章：隐藏 rail/strip/sheet；显示字数 `len / target 字`；Esc 退出；正文居中窄栏。

## 留明日 tomorrow

编辑器留言条；次日问候区展示（demo 当场显示）。

## 微创作 micro

浮窗轻量对话；独立于项目画布；产出可落为灵感卡。