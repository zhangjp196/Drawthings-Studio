# 03 · 画布引擎规格

## 坐标与视口

- 世界坐标：节点/灵感/季框全部存世界 x,y（px）。
- 视口：`#world` 施加 `translate(tx,ty) scale(z)`；每项目独立 `S.view[sel]`，默认 {tx:60, ty:60, z:1}。
- 切换项目：写回旧视口、载入新视口；顶条显示 `Math.round(z*100)%`。

## 交互数值

| 操作 | 行为 | 数值 |
|---|---|---|
| 滚轮 | 平移 tx/ty | 按 delta 直接加 |
| ⌘+滚轮 | 缩放 | `z' = clamp(0.3, 2.5, z * f)`，f 由 deltaY 符号定 |
| fit（初始/按钮） | 适配全节点 | 上限 z=1.4，留边 110px |
| 拖节点 | 改 x,y | pointer down/move/up，落点即 renderMini |
| 点节点 | 开 sheet edit | — |
| 双击季框 | 改名 renSeason | prompt 式输入 |
| 双击灵感 | 改写文本 | — |

## 季框

包围盒 = 季内章节 min/max x,y 外扩（pad ≈ 50/140 量级）；1.5px 虚线 --line2、radius 16、acc 4% 底。跨季不连线。

## 连线

季内相邻章：SVG 贝塞尔（水平方向控制点），stroke --line2；生成中章连线用 acc。

## 节点与灵感

- 章节点 .node：宽 176，radius 12，padding 10/12；标题+摘要+状态点；生成环（conic/SVG）叠右上。
- 灵感 .idea：宽 152，warn 16% 底，rotate(-1.4deg)，12px/1.6 行高。

## 小地图

- 尺寸 148×96，右下 14px；包围盒 = 全节点(含灵感) min/max + pad(50/140)。
- 点色：done=ok / run=acc / idea=warn；视口框按当前 tx,ty,z 换算。
- **点击跳转**：世界坐标 = 包围盒原点 + (click - rect)/scale；视口中心移到该点（tx = stage.w/2 - wx*z）。

## 自动排布 tidy

`x = 季序号*430 + 70`；`y = 季内章序号*132 + 80`；完排 toast「已排布」。用于新建项目首排与手动重排。

## 渲染模型

全量重渲染：`render()` 重建 stage 子树 + renderMini + applyT + renderDaily。demo 规模（<10 章/项目）无性能问题；落地时改 Vue 响应式组件 + 视口 transform 复用。

## 生成态（demo）

`S.gen[章id]` 0→1 由 setTimeout 推进；节点显环、连线变 acc、小地图点 run 色；完成置 status=done。落地替换为 task_manager + SSE 进度事件。