# 04 · 左栏规格（rail 236px）

## 结构（自上而下）

1. **品牌 + 问候**：产品名 + `greet()` 时段问候（见 07）。
2. **sec「项目」**：
   - `pfilter`：搜索输入 `#pfQ`（placeholder「搜索项目」）
   - `pchips`：全部 / 小说 / 漫画 / 短剧（选中 acc 底白字）
   - `select #pfS`：最近 / 名称 / 字数
   - `plist`：行卡列表（细滚动条 6px）
   - `ppager`：‹ x/y ›（每页 10）
3. **sec「全局」**：新建项目 / 工单 / 微创作 / 设置 / 夜昼 toggle。
4. **打卡条**：今日字数 / 连写天数 / 目标进度。

## 检索管线 renderList()

```
arr = projects
  .filter(kind 匹配 && (!q || title.includes(q 小写)))
sort: recent=原序 | name=localeCompare(zh) | words=降序
page: ps=10; clamp 到 pages; slice
行卡: [类型chip最左] [标题省略号] [字数右]
空: 「无匹配项目」
```

- chips 与行内类型 chip 双向同步（点行 chip = 切 kind）。
- 搜索/切类/切排序均重置 page=1。
- 分页按钮越界 disabled。

## 行卡规格

单行 flex：类型 chip（10px、radius 99、kind 配色、flex:none、可点）→ 标题（12.5px，flex:1，ellipsis）→ 字数（10.5px ink3）。选中行 acc-soft 底 + acc 字。行高约 40px（含 padding）。

## 全局段与打卡条

- 工单按钮带未决数 badge；微创作开浮窗；设置开 sheet set；夜昼切 `html.night`。
- 打卡条：`daily.chars / goal` 进度条 + streak 天数；目标可在设置改。

## 空项目兜底

删光项目时自动 push 空项目（id=`n`+base36），保证 sel 有效。