"""小说创作流水线：第三条独立业务线的「项目流」（季大纲 → 分章 → 逐章正文 → TXT 导出）。

与漫画/短剧线刻意分开（见 AGENTS.md）：不复用 ComicPipeline / DramaPipeline，
只共享与类型无关的基础设施（agent / db / config_store / i18n / pipeline_common）。
小说不使用 DrawThings：project.drawthings_config_id 为 NULL，生成只走 LLM 文本。
"""

import uuid

from pydantic import BaseModel
from sqlalchemy import func, or_, select

from i18n import L
from models import Chapter, ChapterVersion, LLMConfig, Project, Season

from .agent import ChapterCount, SeasonArcOut, build_model, make_agent
from .jobs import JobCancelled
from .llm_options import clip_for_context
from .pipeline_common import _now, chars_from_raw, chars_to_text, clip_text, count_range

SEASON_ARC_CONTEXT_CHARS = 1200  # 邻季大纲注入上下文的截断字数（与漫画线一致）
NOVEL_CHAPTER_CHARS = 2000  # 每章正文的目标字数（提示词引导值）


class _NovelChapterOut(BaseModel):
    """分章：单章标题 + 一句话主题摘要（正文在「生成正文」步骤单独写）。"""

    title: str = ""
    summary: str = ""


class NovelPipeline:
    """小说项目流水线：季（篇章）→ 大纲 → 分章规划 → 逐章正文生成。全程无 DrawThings。"""

    def __init__(self, data_dir):
        self.data_dir = data_dir

    # ---------------- 配置 ----------------

    def _llm_cfg(self, db, project: Project, lang: str = "zh") -> LLMConfig:
        cfg = db.get(LLMConfig, project.llm_config_id)
        if cfg is None:
            raise RuntimeError(L(lang, "LLM 配置不存在", "LLM config not found"))
        return cfg

    # ---------------- 项目 ----------------

    def create(self, db, name: str, llm_id: str, title: str = "") -> Project:
        """创建小说项目：name 为主题（种子）；DrawThings 配置为 NULL（小说不使用）。"""
        project = Project(
            id=uuid.uuid4().hex[:12],
            kind="novel",
            title=(title or name).strip()[:200],
            origin=name.strip(),
            llm_config_id=llm_id,
            drawthings_config_id=None,
            status="planning",
            created_at=_now(),
            updated_at=_now(),
        )
        db.add(project)
        db.commit()
        db.refresh(project)
        return project

    def get(self, db, project_id: str) -> Project | None:
        """取小说项目；不存在或类型不符（跨命名空间访问）→ None。"""
        p = db.get(Project, project_id)
        return p if p is not None and p.kind == "novel" else None

    def list_projects(
        self, db, q=None, status=None, sort="desc", limit: int = 10, offset: int = 0
    ) -> tuple[list, int]:
        """列表：状态/关键词（标题或主题）筛选 + 排序（创建时间 / 最近活跃 / 标题 / 字数）。"""
        query = db.query(Project).filter(Project.kind == "novel")
        if status:
            query = query.filter(Project.status == status)
        if q:
            kw = f"%{q}%"
            query = query.filter(or_(Project.title.ilike(kw), Project.origin.ilike(kw)))
        total = query.count()
        if sort == "active":
            order = Project.updated_at.desc()
        elif sort == "asc":
            order = Project.created_at.asc()
        elif sort == "name":
            order = Project.title.asc()
        elif sort == "words":
            words = (
                select(func.coalesce(func.sum(func.length(Chapter.content)), 0))
                .where(Chapter.project_id == Project.id)
                .correlate(Project)
                .scalar_subquery()
            )
            order = words.desc()
        else:
            order = Project.created_at.desc()
        rows = query.order_by(order).limit(limit).offset(offset).all()
        return rows, total

    def delete_project(self, db, project: Project):
        """删除项目：章节、季与项目记录（小说无媒体文件，无需清理磁盘）。"""
        for ch in db.query(Chapter).filter(Chapter.project_id == project.id).all():
            db.delete(ch)
        for s in db.query(Season).filter(Season.project_id == project.id).all():
            db.delete(s)
        db.delete(project)
        db.commit()

    def _save(self, db, project: Project):
        project.updated_at = _now()
        db.add(project)
        db.commit()
        db.refresh(project)

    # ---------------- 季（篇章）管理 ----------------

    def _load_seasons(self, db, project: Project) -> list[Season]:
        """项目下的季，按季号升序。"""
        return db.query(Season).filter(Season.project_id == project.id).order_by(Season.number).all()

    def _get_season(self, db, project: Project, season_id: str) -> Season | None:
        s = db.get(Season, season_id)
        if s and s.project_id == project.id:
            return s
        return None

    def _season_chapters(self, db, project: Project, season: Season) -> list[Chapter]:
        """某一季的章节（按扁平序号有序，即季内顺序）。"""
        return (
            db.query(Chapter)
            .filter(Chapter.project_id == project.id, Chapter.season_id == season.id)
            .order_by(Chapter.index)
            .all()
        )

    def ensure_first_season(self, db, project: Project) -> Season:
        """保证项目至少存在第一季（幂等）：无任何季时自动建第一季，
        并把孤儿章节（season_id 为空的旧数据）并入第一季后重排扁平序号。"""
        seasons = self._load_seasons(db, project)
        if seasons:
            return seasons[0]
        season = Season(
            id=uuid.uuid4().hex[:12],
            project_id=project.id,
            number=1,
            title="",
            created_at=_now(),
            updated_at=_now(),
        )
        db.add(season)
        db.flush()
        orphans = (
            db.query(Chapter)
            .filter(Chapter.project_id == project.id, Chapter.season_id.is_(None))
            .order_by(Chapter.index)
            .all()
        )
        for ch in orphans:
            ch.season_id = season.id
        if orphans:
            self._reindex_flat(db, project)
        db.commit()
        db.refresh(season)
        return season

    def add_season(self, db, project: Project, title: str = "") -> Season:
        """新增一季（季号 = 现有最大季号 + 1；空项目从 1 起）。"""
        seasons = self._load_seasons(db, project)
        number = (seasons[-1].number if seasons else 0) + 1
        season = Season(
            id=uuid.uuid4().hex[:12],
            project_id=project.id,
            number=number,
            title=(title or "").strip(),
            created_at=_now(),
            updated_at=_now(),
        )
        db.add(season)
        db.commit()
        db.refresh(season)
        self._save(db, project)
        return season

    def rename_season(self, db, project: Project, season_id: str, title: str) -> Season:
        """修改季名。"""
        season = self._get_season(db, project, season_id)
        if season is None:
            raise ValueError("季不存在 (Season not found)")
        season.title = (title or "").strip()[:200]
        season.updated_at = _now()
        db.commit()
        db.refresh(season)
        self._save(db, project)
        return season

    def delete_season(self, db, project: Project, season_id: str) -> Project:
        """删除一季：连同其章节；剩余季重排季号 + 章节扁平重编号。"""
        season = self._get_season(db, project, season_id)
        if season is None:
            raise ValueError("季不存在 (Season not found)")
        for ch in self._season_chapters(db, project, season):
            db.delete(ch)
        db.delete(season)
        db.commit()
        for i, s in enumerate(self._load_seasons(db, project), start=1):
            s.number = i
        self._reindex_flat(db, project)
        db.commit()
        self._save(db, project)
        return project

    def save_season(
        self,
        db,
        project: Project,
        season: Season,
        *,
        title: str | None = None,
        arc: str | None = None,
        count_min: int | None = None,
        count_max: int | None = None,
        chapters: list[dict] | None = None,
    ) -> Season:
        """保存季级编辑：季名 / 季大纲 / 章节数量设定 / 每章(标题+摘要+正文)。
        仅更新传入（非 None）的字段；章节按季内序号对账（标题/摘要/正文可手改）。"""
        if title is not None:
            season.title = (title or "").strip()[:200]
        if arc is not None:
            season.arc = (arc or "").strip()
        if count_min is not None or count_max is not None:
            season.count_min, season.count_max = count_range(count_min, count_max)
        if chapters is not None:
            existing = {c.index: c for c in self._season_chapters(db, project, season)}
            for i, item in enumerate(chapters):
                if not isinstance(item, dict):
                    continue
                title_i = str(item.get("title") or "").strip()[:200]
                summary_i = str(item.get("summary") or "").strip()
                ch = existing.get(i)
                if ch is not None:
                    ch.title = title_i
                    ch.summary = summary_i
                    if "content" in item:
                        ch.content = str(item.get("content") or "")
                    self._snapshot(db, ch, ch.content)
        season.updated_at = _now()
        db.commit()
        db.refresh(season)
        self._save(db, project)
        return season

    def _snapshot(self, db, ch, text: str) -> None:
        """章节版本快照：每次保存记一条，仅保留最近 30 条。"""
        db.add(ChapterVersion(chapter_id=ch.id, ts=_now()[11:16], text=text or ""))
        for old in (
            db.query(ChapterVersion)
            .filter(ChapterVersion.chapter_id == ch.id)
            .order_by(ChapterVersion.id.desc())
            .offset(30)
        ):
            db.delete(old)

    def _reindex_flat(self, db, project: Project) -> None:
        """按 (季号, 季内顺序) 重排全部章节的扁平序号 0..N-1。

        季内顺序 = 当前扁平顺序按季分组（保持相对次序）。"""
        flat = db.query(Chapter).filter(Chapter.project_id == project.id).order_by(Chapter.index).all()
        season_no = {s.id: s.number for s in self._load_seasons(db, project)}
        groups: dict[str, list[Chapter]] = {}
        order: list[str] = []
        for ch in flat:
            sid = ch.season_id or ""
            if sid not in groups:
                groups[sid] = []
                order.append(sid)
            groups[sid].append(ch)
        # 排序前记录每季的原始位置作为同季号时的次序 tiebreaker
        orig_pos = {sid: i for i, sid in enumerate(order)}
        order.sort(key=lambda sid: (season_no.get(sid, 0), orig_pos[sid]))
        new_idx = 0
        for sid in order:
            for ch in groups[sid]:
                ch.index = new_idx
                new_idx += 1
        db.commit()

    def _season_base_index(self, db, project: Project, season: Season) -> int:
        """向某季插入新章时的起始扁平序号 = 所有前序季（季号 < 本季）的章节总数。"""
        if season.number <= 1:
            return 0
        prev_ids = [
            s.id
            for s in db.query(Season)
            .filter(Season.project_id == project.id, Season.number < season.number)
            .all()
        ]
        if not prev_ids:
            return 0
        return (
            db.query(Chapter)
            .filter(Chapter.project_id == project.id, Chapter.season_id.in_(prev_ids))
            .count()
        )

    # ---------------- 季大纲 ----------------

    def _require_season_arc(self, season: Season, lang: str = "zh") -> str:
        """取本季大纲；为空即抛错（分章 / 正文等步骤必须先有本季大纲）。"""
        arc = (season.arc or "").strip()
        if not arc:
            raise RuntimeError(
                L(
                    lang,
                    "请先生成或填写本季大纲再继续",
                    "Please create or fill in this season's outline first",
                )
            )
        return arc

    def _compose_season_arc(self, arc: str, beats: list[str]) -> str:
        """把四段式季大纲与关键剧情节点合并为一段可存储文本（beats 作为独立小节追加）。"""
        arc = (arc or "").strip()
        items = [str(b).strip() for b in (beats or []) if str(b).strip()]
        if not items:
            return arc
        lines = "\n".join(f"{i}. {b}" for i, b in enumerate(items, 1))
        return f"{arc}\n\n关键剧情节点：\n{lines}"

    def _season_neighbor_context(self, db, project: Project, season: Season) -> str:
        """全篇已有剧情线：**除本季外、已写过大纲的所有季**（按季号排序），供本季对齐全篇主线。

        紧邻的前/后季额外给出「承接结局 / 埋下钩子」的明确约束；更早的季要求不得推翻其设定。
        每季大纲按字数截断，保证多季时上下文不膨胀。"""
        others = (
            db.query(Season)
            .filter(Season.project_id == project.id, Season.id != season.id)
            .order_by(Season.number.asc())
            .all()
        )
        parts = []
        for s in others:
            arc = clip_text(s.arc, SEASON_ARC_CONTEXT_CHARS)
            if not arc:
                continue
            label = f"第{s.number}季" + (f"（{s.title}）" if s.title else "")
            if s.number == season.number - 1:
                parts.append(f"{label}（紧邻前季）：{arc}\n  → 本季须承接其结局，不要重复其剧情")
            elif s.number == season.number + 1:
                parts.append(f"{label}（紧邻后季）：{arc}\n  → 本季结局需为其埋线，但不要提前展开它的内容")
            elif s.number < season.number:
                parts.append(
                    f"{label}（更早的季，已发生）：{arc}\n  → 本季须与之一致，不得推翻其已确立的设定"
                )
            else:
                parts.append(f"{label}（后续的季）：{arc}\n  → 本季为其铺垫，不要抢跑它的剧情")
        return ("全篇已有剧情线（其他季的大纲）：\n" + "\n".join(parts)) if parts else ""

    async def step_season_arc(
        self, db, project: Project, season: Season, lang: str = "zh", extra_prompt: str = ""
    ) -> Project:
        """生成本季大纲：全篇主线 + 本季四段大纲 + 关键剧情节点；作品标题仅在未命名时采用。"""
        llm_cfg = self._llm_cfg(db, project, lang)
        gprompt = (project.global_prompt or "").strip()
        chars = chars_to_text(chars_from_raw(project.characters))
        season_title = (season.title or "").strip()
        system = (
            "你是资深小说策划。根据项目名称（主题）、全局要求与本季季号/季名，"
            "先在心里理清**整部作品的全篇主线**（开端/发展/高潮/结局，以及贯穿全篇的主线设定），"
            "再据此写**本季**的剧情大纲：说明本季承接主线的哪一段、本季的开端、发展、高潮、结局。\n"
            "大纲分 开端、发展、高潮、结局 四段，每段 1-2 句；"
            "再给出 3-6 条本季**关键剧情节点 beats**（按时间顺序的转折/冲突/爽点节拍，"
            "每条一句话、可独立成章的推进点），供后续分章逐章落位。\n"
            "要求：① 节点均匀覆盖本季全程（开端→高潮→结局），不要都堆在开头或结尾；"
            "② beats 之间为因果递进（前一个引发后一个），最后一条落到本季结局/下一季钩子；"
            "③ 多季作品须对齐全篇已有剧情线：与更早的季保持一致（不推翻其已确立的设定）、"
            "承接紧邻前季的结局、为紧邻后季埋线，且不提前展开后续季的剧情。\n"
            "另请给出一个吸引人的**作品标题**（title，简短精炼，5-15 字为宜）。"
        )
        agent = make_agent(build_model(llm_cfg), system, output_type=SeasonArcOut)
        user = f"项目名称（主题）：{project.origin or ''}\n季号：第 {season.number} 季"
        if season_title:
            user += f"\n季名：{season_title}"
        if gprompt:
            user += f"\n全局要求（风格 + 务必涵盖/遵循的要点）：{gprompt}"
        if chars:
            user += f"\n角色设定（请保持一致）：\n{chars}"
        ctx = self._season_neighbor_context(db, project, season)
        if ctx:
            user += f"\n{ctx}"
        if (extra_prompt or "").strip():
            user += f"\n额外要求：{extra_prompt.strip()}"
        async with agent:
            data = (await agent.run(user)).output
        arc = (data.arc or "").strip()
        if not arc:
            raise RuntimeError(
                L(
                    lang,
                    "模型未返回本季大纲内容，请重试",
                    "The model returned no season outline content — please retry",
                )
            )
        season.arc = self._compose_season_arc(arc, data.beats)
        # 作品标题：仅在尚未命名（还是新建时的项目名）时采用模型建议
        if (data.title or "").strip() and (project.title or "").strip() in (
            "",
            (project.origin or "").strip(),
        ):
            project.title = (data.title or "").strip()[:200]
        season.updated_at = _now()
        db.commit()
        self._save(db, project)
        return project

    # ---------------- 分章规划 ----------------

    async def _plan_chapter_count(
        self, db, project: Project, season: Season, lang: str, count_min: int, count_max: int, model=None
    ) -> int:
        """先定总章数：在 [count_min, count_max] 范围内选一个合适的数。"""
        llm_cfg = self._llm_cfg(db, project, lang)
        gprompt = (project.global_prompt or "").strip()
        arc = self._require_season_arc(season, lang)
        system = "你是分章策划。依据本季大纲判断应拆分为多少章，只给出章数（一个整数）。"
        agent = make_agent(model or build_model(llm_cfg), system, output_type=ChapterCount)
        lo, hi = count_range(count_min, count_max)
        if lo == hi:
            return lo  # 固定值（min=max）：无需 LLM 挑选
        cnt = f"请从 {lo} 到 {hi} 之间选一个合适的章数（若大纲含「关键剧情节点」，章数宜不少于节点数）"
        user = (
            f"全局要求（风格 + 务必涵盖/遵循的要点）：{gprompt}\n" if gprompt else ""
        ) + f"{cnt}\n\n本季大纲：\n{arc}"
        async with agent:
            data = (await agent.run(user)).output
        return max(1, int(data.count or 0))

    async def _plan_one_chapter(
        self,
        db,
        project: Project,
        season: Season,
        lang: str,
        i: int,
        n: int,
        prior: list[tuple[str, str]],
        model=None,
    ) -> tuple[str, str]:
        """规划第 i 章（共 n 章）：返回 (标题, 一句话主题摘要)。
        若本季大纲含「关键剧情节点」，则要求本章落位到对应节点，保证节点均匀覆盖整季。"""
        llm_cfg = self._llm_cfg(db, project, lang)
        chars = chars_to_text(chars_from_raw(project.characters))
        gprompt = (project.global_prompt or "").strip()
        arc = self._require_season_arc(season, lang)
        system = (
            "你是分章策划。为故事规划第 i/n 章，只输出本章：标题（简短）+ 一句话主题摘要"
            "（讲清本章发生什么、如何承接前面章节并推进本季大纲）。"
            "若本季大纲给出了「关键剧情节点」，请让本章**落在对应比例的节点上**"
            "（第 i/n 章对应节点序列中约第 ⌈i/n × 节点数⌉ 个），把该节点展开为本章内容；"
            "不要提前消耗后面的节点，也不要跳过。"
        )
        agent = make_agent(model or build_model(llm_cfg), system, output_type=_NovelChapterOut)
        prior_text = (
            "\n".join(f"第{k}章：{t}（{s}）" for k, (t, s) in enumerate(prior, 1))
            or "（本章为第一章，尚无前置章节）"
        )
        prior_text = clip_for_context(prior_text, int(getattr(llm_cfg, "context_length", 0) or 0), 0.4)
        user = (
            (f"全局要求（风格 + 务必涵盖/遵循的要点）：{gprompt}\n" if gprompt else "")
            + (f"角色设定：{chars}\n" if chars else "")
            + f"共 {n} 章，现在规划第 {i} 章（进度 {i}/{n}）。\n已规划章节（承接其剧情）：\n{prior_text}\n\n"
            f"本季大纲（含关键剧情节点，请按比例落位）：\n{arc}"
        )
        async with agent:
            data = (await agent.run(user)).output
        return ((data.title or f"第{i}章").strip(), (data.summary or "").strip())

    def _rebuild_chapters(self, db, project: Project, season: Season, plan: list[tuple[str, str]]) -> None:
        """按 [(标题, 主题摘要)] 重建**该季**章节：清空旧章节后按序建新的（正文留空待生成）。"""
        for ch in self._season_chapters(db, project, season):
            db.delete(ch)
        db.commit()
        base = self._season_base_index(db, project, season)
        for i, (title, summary) in enumerate(plan):
            db.add(
                Chapter(
                    project_id=project.id, season_id=season.id, index=base + i, title=title, summary=summary
                )
            )
        db.commit()
        self._reindex_flat(db, project)

    async def step_chapters(
        self, db, project: Project, season: Season, lang: str = "zh", count_min: int = 0, count_max: int = 0
    ) -> Project:
        """「章节规划」：依据季大纲/风格 + 章节数量范围（min~max）规划章节（标题 + 主题摘要）。
        会清空该季已有章节（按大纲重新拆章）。status → chaptered。"""
        self._require_season_arc(season, lang)
        season.count_min, season.count_max = count_range(count_min, count_max)
        model = build_model(self._llm_cfg(db, project, lang))  # 复用同一模型（连接池），避免逐章重建
        n = await self._plan_chapter_count(
            db, project, season, lang, season.count_min, season.count_max, model=model
        )
        prior: list[tuple[str, str]] = []
        plan: list[tuple[str, str]] = []
        for i in range(1, n + 1):
            t, s = await self._plan_one_chapter(db, project, season, lang, i, n, prior, model=model)
            prior.append((t, s))
            plan.append((t, s))
        self._rebuild_chapters(db, project, season, plan)
        project.status = "chaptered"
        self._save(db, project)
        return project

    # ---------------- 正文生成 ----------------

    async def step_generate(
        self,
        db,
        project: Project,
        season: Season,
        lang: str = "zh",
        indices: list[int] | None = None,
        progress_cb=None,
        chapter_cb=None,
        cancel_event=None,
    ) -> Project:
        """逐章生成正文（写入 Chapter.content）。

        indices=None：只生成**尚无正文**的章节（已生成的跳过）；给出 indices：强制重写指定章。
        progress_cb(step, total) / chapter_cb(chapter) 供任务进度与逐章推送。
        cancel_event 置位时抛 JobCancelled（任务取消）。单章失败不阻塞后续章节，
        失败章标 error 并推送；全部跑完后若有失败则汇总抛错（任务标 error）。"""
        arc = self._require_season_arc(season, lang)
        llm_cfg = self._llm_cfg(db, project, lang)
        model = build_model(llm_cfg)
        chapters = self._season_chapters(db, project, season)
        if indices is None:
            targets = [c for c in chapters if not (c.content or "").strip()]
        else:
            wanted = {int(i) for i in indices}
            targets = [c for c in chapters if c.index in wanted]
        gprompt = (project.global_prompt or "").strip()
        chars = chars_to_text(chars_from_raw(project.characters))
        total = len(targets)
        errors: list[str] = []
        for k, ch in enumerate(targets, 1):
            if cancel_event is not None and cancel_event.is_set():
                raise JobCancelled()
            prior = [
                (c.title, c.summary) for c in chapters if c.index < ch.index and (c.summary or "").strip()
            ]
            prior_text = (
                "\n".join(f"第{i + 1}章：{t}（{s}）" for i, (t, s) in enumerate(prior))
                or "（本章为第一章，尚无前置章节）"
            )
            prior_text = clip_for_context(prior_text, int(getattr(llm_cfg, "context_length", 0) or 0), 0.4)
            # 上一章结尾片段：保证行文衔接（只取末尾一小段，避免上下文膨胀）
            prev_tail = ""
            prevs = [c for c in chapters if c.index < ch.index and (c.content or "").strip()]
            if prevs:
                prev_tail = (prevs[-1].content or "").strip()[-400:]
            system = (
                "你是小说正文写手。根据季大纲、角色设定与前情，撰写指定章节的**正文**："
                "只输出正文本身（不要章节标题、不要解释、不要 markdown 标记）。"
                "要求：情节连贯完整、对话自然、与角色设定和前情一致、不提前消耗尚未到的剧情节点。"
            )
            user = (
                (f"全局要求（风格 + 务必涵盖/遵循的要点）：{gprompt}\n" if gprompt else "")
                + (f"角色设定（请保持一致）：{chars}\n" if chars else "")
                + f"本季大纲（含关键剧情节点）：{arc}\n"
                + f"前情摘要：{prior_text}\n"
                + (f"上一章结尾（供衔接）：{prev_tail}\n" if prev_tail else "")
                + f"现在撰写第 {ch.index + 1} 章《{ch.title}》：{ch.summary}\n"
                + f"请撰写本章正文（约 {NOVEL_CHAPTER_CHARS} 字）。"
            )
            agent = make_agent(model, system, output_type=str)
            try:
                async with agent:
                    text = (await agent.run(user)).output
                text = (text or "").strip()
                if not text:
                    raise RuntimeError(
                        L(
                            lang,
                            "模型未返回正文内容，请重试",
                            "The model returned no chapter content — please retry",
                        )
                    )
                ch.content = text
                self._snapshot(db, ch, text)
                ch.status = "done"
                ch.error = ""
                db.commit()
            except Exception as e:
                ch.status = "error"
                ch.error = str(e)[:2000]
                db.commit()
                if chapter_cb:
                    chapter_cb(ch)
                errors.append(f"第{ch.index + 1}章：{e}")
                continue
            if progress_cb:
                progress_cb(k, total)
            if chapter_cb:
                chapter_cb(ch)
        if errors:
            raise RuntimeError(
                L(
                    lang,
                    f"{len(errors)} 章正文生成失败：" + "；".join(errors)[:500],
                    f"{len(errors)} chapter(s) failed: " + "; ".join(errors)[:500],
                )
            )
        self._save(db, project)
        return project

    # ---------------- 导出 ----------------

    def export_text(self, db, project: Project) -> str:
        """导出全书文本：作品标题 + 各季（季名）+ 各章（章名 + 正文）。"""
        lines = [f"# {project.title or project.origin}", ""]
        for s in self._load_seasons(db, project):
            chs = self._season_chapters(db, project, s)
            if not chs:
                continue
            label = f"第{s.number}季" + (f"：{s.title}" if s.title else "")
            lines.append(f"## {label}")
            lines.append("")
            for ch in chs:
                lines.append(f"### 第{ch.index + 1}章 {ch.title}".rstrip())
                lines.append("")
                lines.append((ch.content or "").strip() or "（正文尚未生成）")
                lines.append("")
        return "\n".join(lines)
