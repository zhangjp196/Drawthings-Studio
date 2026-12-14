# 02 · 数据模型与存储映射

## 内存态 S（原型）

```
S = {
  sel,                                  // 当前项目 id
  projects: [P],
  tasks: [{id,name,status,cancelled,note[]}],
  gen: {章id: 0..1},                    // 生成进度（demo）
  view: {项目id: {tx,ty,z}},            // 每项目独立视口
  ui: {sheet: mode|null, ch: 章id|null},
  cfg: {model, endpoint, temp, autoVer},
  daily: {chars, streak, goal},
  mSet: {}, restSaid: bool, tomorrow: str|null,
  pf: {q, kind, sort, page},
  night: bool,
}
P = {
  id, kind: 'novel'|'comic'|'drama', title,
  seasons: [{id, title}],
  ideas:   [{id, x, y, text}],
  bible:   [{id, type:'人物'|'世界'|'物件', name, note}],
  chapters:[C],
}
C = {
  id, s: seasonId, title, summary, target,
  content, status: 'done'|'pending'|'run',
  x, y,                                 // 画布坐标
  versions: [{t, text}],                // t=拟人时间戳
  review: {score, comment} | null,
}
```

id 前缀约定：项目 n / 季 s / 章 a(小说) b(漫画) e(短剧) / 灵感 i / 设定 w / 新增用 `'n'+Date.now().toString(36)`。

## 落地表映射（SQLite，迁移写 db.py 幂等）

| 原型字段 | 表.列 | 备注 |
|---|---|---|
| P.title/kind | projects.title / kind | kind 已存在 |
| seasons | seasons | 现有表 |
| C.content/status | chapters.content / status | 现有 |
| C.x / C.y | chapters.x / chapters.y | **新增列**，默认 0 |
| C.versions | chapter_versions(id, chapter_id, ts, text) | **新表** |
| C.review | chapters.review_score / review_comment | **新增列**，可空 |
| ideas | canvas_ideas(id, project_id, x, y, text) | **新表** |
| bible | bible_entries(id, project_id, kind, name, note) | **新表**（kind=人物/世界/物件） |
| cfg | config_store（现有） | 不进配置文件 |
| daily/mSet/restSaid | 内存态即可；打卡落地加 user_daily | 可选 |

## 导出

- 单章：章 content TXT。
- 全部：按季→章顺序拼接 TXT（对齐 micro「会话文本按序导出」约定）。
- 重置演示：清空回种子（demo 语义；落地为「恢复示例项目」独立动作）。

## 一致性规则

- 删除章：从 chapters 移除；versions 级联删。
- 删除项目：confirm；删空自动补空项目兜底（保证画布不空白崩溃）。
- 切换项目：保存视口到 S.view[旧sel]，恢复新 sel 视口（默认 {60,60,1}）。
