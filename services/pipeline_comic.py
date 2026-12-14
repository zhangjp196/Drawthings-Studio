"""漫画流水线（独立）：一句话 -> 全局(全局要求/封面) -> 各季(季大纲/季角色/章节规划) -> 剧本编写 -> 逐章生图。

与短剧流水线（pipeline_drama.py）完全独立、互不共享业务逻辑：
- 剧本系统提示词面向漫画（一页多格、格内带文字、竖版构图）；
- 逐章生成调用 DrawThings **生图**（generate_image），前章图作参考；
- 导出支持 ZIP / PDF（各章图片拼多页 PDF）。

设计约定：漫画 / 短剧刻意分成两条重复的独立线（便于分开开发维护），
改本线时按需在 pipeline_drama.py 对称修改，**请勿合并 / 勿抽共享基座**（见 AGENTS.md）。

数据全部走 SQLite（models.py），媒体文件存 data/media。
每个项目携带所选 LLMConfig / DrawThingConfig 的 id，运行时现场构建客户端，
因此不同项目可用不同的端点/模型/模式。

多季（篇章）设计（统一世界观 + 各季独立故事，类似七龙珠）：
- 项目层：global_prompt（全局要求：风格 + 要点）/ 封面，全局共享；**角色只挂在季上**（无项目层核心角色）；
- 季层：每季有自己的 arc（季大纲）/ characters（本季新增角色）/ 章节数量设定 / 章节；
- **不再有项目层总纲**：「生成本季大纲」一步同时负责全篇主线与本季路线，作品标题也随该步产出；
- 章节 index 为扁平全局序号（按季连续），季内展示序号由分组位置计算；
- 剧本/生成上下文 = 全局要求 + 季大纲 + 截至本季的全部季角色；
- 连续性：首章（第 1 季第 1 章）用封面（若开启），其余章用上一章媒体（跨季承接上季末章）。
"""

import logging
import shutil
import uuid
import zipfile
from functools import partial
from pathlib import Path

from PIL import Image
from pydantic import BaseModel
from sqlalchemy import func, or_, select

from config_store import ConfigStore
from i18n import L
from models import Chapter, ChapterVersion, DrawThingConfig, LLMConfig, Project, Season

from .agent import (
    ChapterCount,
    ChapterOut,
    CharDescOut,
    CharsOut,
    ImportOut,
    ScoreOut,
    ScriptOut,
    SeasonArcOut,
    build_model,
    make_agent,
)
from .capabilities import _model_override, dt_client, prompt_language, ref_image_enabled
from .drawthings_options import SAMPLERS, validate_generation_options
from .jobs import JobCancelled
from .llm_options import clip_for_context
from .media_files import image_size, safe_file_base, save_images_pdf
from .pipeline_common import (
    MAX_SCORE_REDO,
    _cjk_font_path,
    _now,
    chars_from_raw,
    chars_to_raw,
    chars_to_text,
    clip_text,
    count_range,
    run_sync,
)


class _CoverPrompts(BaseModel):
    prompt: str
    negative_prompt: str = ""


class _ScriptWithOptions(ScriptOut):
    """本次剧本可选的 Draw Things 高级参数；缺省使用配置或预设。"""

    negative_prompt: str = ""
    seed: int | None = None
    guidance: float | None = None
    strength: float | None = None
    sampler: str | None = None


# 全篇剧情线上下文里，单季大纲最多注入的字数（多季时按此截断，避免上下文膨胀）
SEASON_ARC_CONTEXT_CHARS = 500


logger = logging.getLogger("drawthings")

# 漫画出图安全网：避免模型在画面里画出不稳定/穿帮元素（字幕条、时间码、水印、logo、网址/UI 叠加等）。
# 注意：漫画页**保留**对白气泡与对白文字（这是漫画的组成部分），只禁止与故事无关的叠加元素，
# 并强调光影与场景稳定一致（避免光源突变/场景跳变导致前后章穿帮）。
_COMIC_IMAGE_NOISE_SUFFIX = (
    ", clean comic lineart, free of subtitles, subtitle bars, captions strips, "
    "timestamps, timecodes, clocks, watermarks, logos, website URLs or UI overlays, "
    "and any unintended text; keep only the planned speech bubbles and narration; "
    "consistent lighting and stable scene"
)


class ComicPipeline:
    def __init__(self, data_dir):
        self.data_dir = str(data_dir)

    # ---------------- 客户端构造 ----------------
    def _configs(self, db, project, lang: str = "zh") -> tuple[LLMConfig, DrawThingConfig]:
        cs = ConfigStore(db)
        llm_cfg = cs.get_llm(project.llm_config_id)
        dt_cfg = cs.get_drawthing(project.drawthings_config_id)
        if not llm_cfg or not dt_cfg:
            raise RuntimeError(
                L(
                    lang,
                    "项目所选配置已被删除，请到「配置管理」重新选择或新建",
                    "The selected config was deleted — re-select or create one in Settings",
                )
            )
        return llm_cfg, dt_cfg

    def _clients(self, db, project, lang: str = "zh"):
        """DrawThings 客户端（出图/出视频用；仅 gRPC）。

        功能级模型 / 参考图开关：项目自选的覆盖配置（留空 = 跟随配置）。"""
        _, dt_cfg = self._configs(db, project, lang)
        return dt_client(dt_cfg, self.data_dir, project)

    def _llm_cfg(self, db, project, lang: str = "zh") -> LLMConfig:
        llm_cfg, _ = self._configs(db, project, lang)
        return llm_cfg

    # ---------------- 项目生命周期 ----------------
    def create(
        self, db, kind: str, origin: str, llm_config_id: str, drawthings_config_id: str, title: str = ""
    ) -> Project:
        """新建漫画项目（kind 参数保留供调度门面兼容；漫画流水线固定 kind=comic）。"""
        project = Project(
            id=uuid.uuid4().hex[:12],
            kind="comic",
            title=(title or "").strip(),
            origin=origin,
            llm_config_id=llm_config_id,
            drawthings_config_id=drawthings_config_id,
            dt_loras_image=[],
            dt_loras_video=[],
            created_at=_now(),
            updated_at=_now(),
            status="planning",
        )
        db.add(project)
        db.commit()
        db.refresh(project)
        self.ensure_first_season(db, project)  # 新项目默认带第一季
        return project

    def get(self, db, project_id: str) -> Project:
        return db.get(Project, project_id)

    def _rm_media(self, path: str):
        """删除媒体文件（仅限 data/media 目录内；失败静默忽略）。"""
        try:
            media_dir = Path(self.data_dir) / "media"
            p = Path(path or "")
            if p and p.is_file() and p.resolve().is_relative_to(media_dir.resolve()):
                p.unlink()
        except OSError:
            pass

    def delete_project(self, db, project: Project):
        """删除项目：先删媒体文件（章节媒体 + 封面 + 各季角色参考图），再删季、章节与项目记录。"""
        for ch in db.query(Chapter).filter(Chapter.project_id == project.id).all():
            self._rm_media(ch.media_path)
            db.delete(ch)
        for s in db.query(Season).filter(Season.project_id == project.id).all():
            for c in chars_from_raw(s.characters):
                self._rm_media(c.get("image"))
            db.delete(s)
        self._rm_media(project.first_image)
        db.delete(project)
        db.commit()

    def list_projects(
        self, db, kind=None, status=None, q=None, sort="desc", limit: int = 10, offset: int = 0
    ) -> tuple[list, int]:
        """列表：类型/状态/关键词（标题或主题）筛选 + 排序。

        sort: "desc"=最新创建 / "asc"=最早创建 / "active"=最近活跃 / "name"=标题 / "words"=字数降序。"""
        query = db.query(Project)
        if kind:
            query = query.filter(Project.kind == kind)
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

    def _combined_chars(self, db, project: Project, season: Season) -> list[dict]:
        """本季可用角色 = 第 1..本季 全部季的角色合并（同 id 者后季覆盖前季）。

        已无项目层核心角色：角色全部挂在季上。后续季会参考前面各季的角色，
        因此本季的剧情 / 剧本上下文必须能看到**截至本季**的所有角色（不含后续季，避免剧透）。"""
        # 按**名字**去重（而非 id）：每季生成角色时 id 都是新 UUID，同一个人物会被重复登记；
        # 后面的季覆盖前面的描述，保留最新的设定。
        merged: dict[str, dict] = {}
        global_names = set()
        for c in chars_from_raw(project.characters):
            key = (c.get("name") or "").strip() or c["id"]
            merged[key] = dict(c)
            global_names.add(key)
        rows = (
            db.query(Season)
            .filter(Season.project_id == project.id, Season.number <= season.number)
            .order_by(Season.number.asc())
            .all()
        )
        for s in rows:
            for c in chars_from_raw(s.characters):
                key = (c.get("name") or "").strip() or c["id"]
                if key in global_names:
                    continue  # 全局角色优先；季里同名的旧数据不重复注入
                merged[key] = dict(c)
        return list(merged.values())

    def project_chars(self, project: Project) -> list[dict]:
        return chars_from_raw(project.characters)

    def save_project_chars(self, db, project: Project, characters: list[dict]) -> list[dict]:
        """保存全局角色（名字+描述，按 id 保留参考图）；同名的季角色由调用方/迁移负责清理。"""
        existing = {c["id"]: c for c in chars_from_raw(project.characters)}
        result = []
        for item in characters:
            if not isinstance(item, dict):
                continue
            cid = str(item.get("id") or "").strip() or uuid.uuid4().hex[:12]
            old = existing.get(cid) or {}
            img = (old.get("image") or "").strip()
            if img and not Path(img).is_file():
                img = ""
            result.append(
                {
                    "id": cid,
                    "name": str(item.get("name") or "").strip(),
                    "description": str(item.get("description") or "").strip(),
                    "image": img,
                }
            )
        project.characters = chars_to_raw(result)
        # 全局角色优先：清掉各季里同名的旧副本，保证「季角色不在全局中」。
        global_names = {c["name"] for c in result if c.get("name")}
        for season_row in db.query(Season).filter(Season.project_id == project.id).all():
            kept = [
                c
                for c in chars_from_raw(season_row.characters)
                if (c.get("name") or "").strip() not in global_names
            ]
            season_row.characters = chars_to_raw(kept)
        self._save(db, project)
        return result

    def move_character(self, db, project: Project, season: Season, char_id: str, to_global: bool) -> dict:
        """全局角色 <-> 季角色 迁移（同一时间只存在于一处）。"""
        global_chars = chars_from_raw(project.characters)
        season_chars = chars_from_raw(season.characters)
        source = season_chars if to_global else global_chars
        target = global_chars if to_global else season_chars
        char = next((c for c in source if c["id"] == char_id), None)
        if char is None:
            raise ValueError("角色不存在")
        name = (char.get("name") or "").strip()
        source.remove(char)
        if name and any((c.get("name") or "").strip() == name for c in target):
            raise ValueError("目标范围已存在同名角色")
        target.append(char)
        if to_global:
            project.characters = chars_to_raw(global_chars)
            season.characters = chars_to_raw(season_chars)
        else:
            season.characters = chars_to_raw(season_chars)
            project.characters = chars_to_raw(global_chars)
        self._save(db, project)
        return char

    def _first_season_chars(self, db, project: Project) -> list[dict]:
        """开篇季的角色（作品封面用）：取第 1季的角色；还没有任何季时返回空。

        只读——生成封面提示词不该顺手新建季。"""
        seasons = self._load_seasons(db, project)
        return self._combined_chars(db, project, seasons[0]) if seasons else []

    def _require_season_chars(self, project: Project, season: Season, lang: str = "zh") -> list[dict]:
        """本季可用角色 = 全局角色 + 本季角色；两者都为空才拦下。"""
        global_chars = chars_from_raw(project.characters)
        season_chars = chars_from_raw(season.characters)
        if not global_chars and not season_chars:
            raise RuntimeError(
                L(
                    lang,
                    "还没有角色，请先生成或填写全局/本季角色再继续",
                    "No characters yet — generate or fill global/season characters first",
                )
            )
        return global_chars + season_chars

    def _require_season_arc(self, season: Season, lang: str = "zh") -> str:
        """取本季大纲；为空即抛错（分章 / 季角色等步骤必须先有本季大纲）。

        项目层不再有总纲兜底：季大纲是唯一的剧情依据，为空时静默继续会让 LLM 凭空编剧情。"""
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

    def _overall_arc(self, db, project: Project) -> str:
        """全篇主线（供项目级步骤参考：作品封面提示词）。

        已无项目层总纲，取**第一季大纲**作为全篇起点 —— 第 1 季的路线即作品开篇主线。
        第 1 季大纲尚未生成时返回空串（调用方按「无大纲」处理）。"""
        first = db.query(Season).filter(Season.project_id == project.id).order_by(Season.number.asc()).first()
        return (first.arc or "").strip() if first is not None else ""

    def _prev_season_last_chapter(self, db, project: Project, season: Season) -> Chapter | None:
        """上一季最后一章（用于新季第 1 章的参考图链）。"""
        if season.number <= 1:
            return None
        prev = (
            db.query(Season)
            .filter(Season.project_id == project.id, Season.number == season.number - 1)
            .first()
        )
        if not prev:
            return None
        chs = self._season_chapters(db, project, prev)
        return chs[-1] if chs else None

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
        """删除一季：连同其章节（清理媒体）与季角色参考图；剩余季重排季号 + 章节扁平重编号。"""
        season = self._get_season(db, project, season_id)
        if season is None:
            raise ValueError("季不存在 (Season not found)")
        for ch in self._season_chapters(db, project, season):
            self._rm_media(ch.media_path)
            db.delete(ch)
        for c in chars_from_raw(season.characters):
            self._rm_media(c.get("image"))
        db.delete(season)
        db.commit()
        # 剩余季重排季号（保持相对顺序连续 1..S）
        for i, s in enumerate(self._load_seasons(db, project), start=1):
            s.number = i
        self._reindex_flat(db, project)
        db.commit()
        self._save(db, project)
        return project

    def _reindex_flat(self, db, project: Project) -> None:
        """按 (季号, 季内顺序) 重排全部章节的扁平序号 0..N-1。

        季内顺序 = 当前扁平顺序按季分组（保持相对次序）。"""
        flat = self._load_chapters(db, project)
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
        # （不能直接 order.index(sid)：list.sort 在计算 key 时会清空原列表，导致 index 抛 ValueError）
        orig_pos = {sid: i for i, sid in enumerate(order)}
        order.sort(key=lambda sid: (season_no.get(sid, 0), orig_pos[sid]))
        new_idx = 0
        for sid in order:
            for ch in groups[sid]:
                ch.index = new_idx
                new_idx += 1
        db.commit()

    def _season_base_index(self, db, project: Project, season: Season) -> int:
        """向某季插入新章时的起始扁平序号 = 所有前序季（季号 < 本季）的章节总数；无前序季返回 0。

        （旧实现只算紧邻上一季的章数——第 3 季起新章会与更前面的季撞号；
        收尾仍统一走 _reindex_flat 保证整体 0..N-1 连续。）"""
        if season.number <= 1:
            return 0
        prev_ids = [
            s.id
            for s in (
                db.query(Season).filter(Season.project_id == project.id, Season.number < season.number).all()
            )
        ]
        if not prev_ids:
            return 0
        return (
            db.query(Chapter)
            .filter(Chapter.project_id == project.id, Chapter.season_id.in_(prev_ids))
            .count()
        )

    # ---------------- 企划（每步独立生成：季大纲 / 角色设定）+ 章节规划 ----------------
    async def gen_project_char_description(self, db, project: Project, char_id: str, lang: str = "zh") -> str:
        """AI 生成单个全局角色的形象/性格描述（纯文本）。"""
        chars = chars_from_raw(project.characters)
        char = next((c for c in chars if c["id"] == char_id), None)
        if char is None:
            raise ValueError("角色不存在")
        llm_cfg = self._llm_cfg(db, project, lang)
        arcs = [
            (s.arc or "").strip()
            for s in db.query(Season).filter(Season.project_id == project.id).order_by(Season.number).all()
            if (s.arc or "").strip()
        ]
        system = "你是资深漫画/短剧策划。为一个全局角色写 形象/性格/核心动机（2-4 句），供所有季保持角色一致；只根据文字信息描述。"
        user = f"作品主题：{project.origin}"
        if (project.global_prompt or "").strip():
            user += f"\n全局要求：{project.global_prompt.strip()}"
        if arcs:
            user += "\n各季大纲：\n" + "\n".join(f"- {a}" for a in arcs)
        user += f"\n角色名字：{char.get('name') or ''}\n请写出这个角色的形象 / 性格 / 核心动机。"
        agent = make_agent(build_model(llm_cfg), system, output_type=CharDescOut)
        async with agent:
            data = (await agent.run(user)).output
        desc = (data.description or "").strip()
        if not desc:
            raise RuntimeError(
                L(lang, "模型未返回角色描述，请重试", "The model returned no description — please retry")
            )
        char["description"] = desc
        project.characters = chars_to_raw(chars)
        self._save(db, project)
        return desc

    async def step_season_arc(
        self, db, project: Project, season: Season, lang: str = "zh", extra_prompt: str = ""
    ) -> Project:
        """「生成本季大纲」：**一次调用同时负责全篇主线与本季路线**（原「生成大纲」已并入本步）。

        输入：项目名称（主题）+ 全局要求 + 本季季号/季名 + 全篇已有剧情线（其他季的大纲）；
        输出：本季四段式大纲 + 3-6 条关键剧情节点 beats，供后续分章逐章落位。
        作品标题也随本步产出（仅当尚未命名时采用，可在总体页手动改）。
        不触碰全局要求 / 角色 / 章节。"""
        llm_cfg = self._llm_cfg(db, project, lang)
        gprompt = (project.global_prompt or "").strip()
        season_no = season.number
        season_title = (season.title or "").strip()
        chars = chars_to_text(self._combined_chars(db, project, season))
        system = (
            "你是资深漫画/短剧策划兼编剧。根据项目名称（主题）、全局要求与本季季号/季名，"
            "先在心里理清**整部作品的全篇主线**（开端/发展/高潮/结局，以及贯穿全篇的主线设定），"
            "再据此写**本季**的剧情大纲：说明本季承接主线的哪一段、本季的开端、发展、高潮、结局。\n"
            "大纲分 开端、发展、高潮、结局 四段，每段 1-2 句；"
            "再给出 3-6 条本季**关键剧情节点 beats**（按时间顺序的转折/冲突/爽点节拍，"
            "每条一句话、可独立成章的推进点），供后续分章逐章落位。\n"
            "要求：① 节点均匀覆盖本季全程（开端→高潮→结局），不要都堆在开头或结尾；"
            "② beats 之间为因果递进（前一个引发后一个），最后一条落到本季结局/下一季钩子；"
            "③ 多季作品须对齐全篇已有剧情线：与更早的季保持一致（不推翻其已确立的设定）、承接紧邻前季的结局、"
            "为紧邻后季埋线，且不提前展开后续季的剧情。\n"
            "另请给出一个吸引人的**作品标题**（title，简短精炼，5-15 字为宜）与一个简洁的"
            "**季名**（篇章名，如「赛亚人篇」）。"
        )
        agent = make_agent(build_model(llm_cfg), system, output_type=SeasonArcOut)
        user = f"项目名称（主题）：{project.origin or ''}\n季号：第 {season_no} 季"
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
            user += f"\n额外要求：{(extra_prompt or '').strip()}"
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
        # 若本季尚无名字且模型给出，则采用模型建议的季名
        if not season_title and (data.title or "").strip():
            season.title = (data.title or "").strip()
        self._save(db, project)
        return project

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

        不只看紧邻前后季 —— 否则第 3 季完全不知道第 1、2 季讲过什么，多季之间会主线漂移
        （项目层已无独立总纲，各季大纲就是全篇主线的唯一载体，必须互相可见）。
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

    async def step_project_chars(
        self, db, project: Project, lang: str = "zh", extra_prompt: str = ""
    ) -> Project:
        """「生成全局角色」：基于作品主题 + 全局要求 + 各季大纲，生成全季共享的核心角色。"""
        llm_cfg = self._llm_cfg(db, project, lang)
        gprompt = (project.global_prompt or "").strip()
        arcs = [
            (s.arc or "").strip()
            for s in db.query(Season).filter(Season.project_id == project.id).order_by(Season.number).all()
            if (s.arc or "").strip()
        ]
        existing = chars_from_raw(project.characters)
        system = (
            "你是资深漫画/短剧策划。根据作品主题、全局要求与各季大纲，列出贯穿全作品的核心角色："
            "每个角色给出 名字 + 形象/性格/核心动机（每人 2-4 句），供所有季保持人物一致。"
            "至少给出一个角色；不要重复同名人物。"
        )
        user = f"作品主题：{project.origin}"
        if gprompt:
            user += f"\n全局要求（风格 + 务必遵循的要点）：{gprompt}"
        if arcs:
            user += "\n各季大纲：\n" + "\n".join(f"- {a}" for a in arcs)
        if existing:
            user += "\n已有全局角色（请沿用其设定，仅补充缺失人物）：\n" + chars_to_text(existing)
        if (extra_prompt or "").strip():
            user += f"\n额外要求：{extra_prompt.strip()}"
        agent = make_agent(build_model(llm_cfg), system, output_type=CharsOut)
        async with agent:
            data = (await agent.run(user)).output
        old_by_name = {(c.get("name") or "").strip(): c for c in existing}
        chars = []
        seen = set()
        for c in data.characters or []:
            name = (c.name or "").strip()
            if not name or name in seen:
                continue
            seen.add(name)
            old = old_by_name.get(name) or {}
            chars.append(
                {
                    "id": old.get("id") or uuid.uuid4().hex[:12],
                    "name": name,
                    "description": (c.description or "").strip(),
                    "image": old.get("image") or "",
                }
            )
        if not chars:
            raise RuntimeError(
                L(
                    lang,
                    "模型未返回全局角色，请重试",
                    "The model returned no global characters — please retry",
                )
            )
        self.save_project_chars(db, project, chars)
        return project

    async def step_season_chars(
        self, db, project: Project, season: Season, lang: str = "zh", extra_prompt: str = ""
    ) -> Project:
        """「生成本季角色」：基于本季大纲 + 全局要求 + **前面各季已有角色**，列出本季角色。

        角色只挂在季上（无项目层核心角色）：生成时会看到第 1..本季-1 季的角色并**沿用**
        前面已建立的人物，只补本季新出场的人物，保证跨季人物形象连贯。
        本季角色**不得为空** —— 角色是各章提示词保持人物一致的唯一依据。"""
        llm_cfg = self._llm_cfg(db, project, lang)
        gprompt = (project.global_prompt or "").strip()
        season_arc = self._require_season_arc(season, lang)
        prior = self._combined_chars(db, project, season)  # 含本季旧角色（重生成时沿用）
        prior_names = "、".join((c.get("name") or "").strip() for c in prior if (c.get("name") or "").strip())
        prior_text = chars_to_text(prior)
        system = (
            "你是资深漫画/短剧策划。根据本季剧情大纲与已有角色，列出**本季出场**的角色："
            "已有角色请沿用其设定（可微调，但不要改名或重写成另一个人物），只补本季新出场的人物；"
            "每个角色给出 名字 + 形象/性格/核心动机（每人 2-4 句），供本篇章各章保持角色一致。"
            "本季至少要有一个角色。"
        )
        agent = make_agent(build_model(llm_cfg), system, output_type=CharsOut)
        user = f"本季大纲：\n{season_arc}"
        if gprompt:
            user += f"\n全局要求（风格 + 务必遵循的要点）：{gprompt}"
        if prior_text:
            user += f"\n已有角色（请沿用，仅在需要时补充本季新增的人物）：\n{prior_text}"
        if prior_names:
            user += f"\n已有人物：{prior_names}"
        if (extra_prompt or "").strip():
            user += f"\n额外要求：{(extra_prompt or '').strip()}"
        async with agent:
            data = (await agent.run(user)).output
        chars = [
            {
                "id": uuid.uuid4().hex[:12],
                "name": (c.name or "").strip(),
                "description": (c.description or "").strip(),
                "image": "",
            }
            for c in (data.characters or [])
            if ((c.name or "").strip() or (c.description or "").strip())
        ]
        global_names = {
            (c.get("name") or "").strip()
            for c in chars_from_raw(project.characters)
            if (c.get("name") or "").strip()
        }
        # 全局角色已独立保存；本季只保留不在全局中的新增人物。
        chars = [c for c in chars if (c.get("name") or "").strip() not in global_names]
        if not chars and not global_names:
            raise RuntimeError(
                L(
                    lang,
                    "本季还没有角色：模型未返回角色设定，请重试",
                    "No characters for this season — the model returned none, please retry",
                )
            )
        # 重新生成本季角色 = 整体替换：清理旧季角色的参考图文件（若有）
        for old in chars_from_raw(season.characters):
            self._rm_media(old.get("image"))
        season.characters = chars_to_raw(chars)
        self._save(db, project)
        return project

    async def gen_char_description(
        self, db, project: Project, season: Season, char_id: str, lang: str = "zh"
    ) -> str:
        """AI 生成单个季角色的形象/性格描述（2-4 句）。
        该角色有参考图且 LLM 支持视觉时，以图片为形象基准（文设贴合图）；
        并结合全局要求 / 本季大纲保持一致。返回写回后的描述。"""
        llm_cfg = self._llm_cfg(db, project, lang)
        chars = chars_from_raw(season.characters)
        char = next((c for c in chars if c["id"] == char_id), None)
        if char is None:
            raise ValueError("角色不存在 (Character not found)")
        gprompt = (project.global_prompt or "").strip()
        arc = (season.arc or "").strip()
        name = (char.get("name") or "").strip()
        system = (
            "你是资深漫画/短剧策划。为一个角色写 形象/性格/核心动机（2-4 句），供后续各章保持角色一致。"
            "只根据文字信息描述外形（服饰 / 相貌 / 气质等）。"
        )
        agent = make_agent(build_model(llm_cfg), system, output_type=CharDescOut)
        user_text = f"项目名称（主题）：{project.origin}"
        if gprompt:
            user_text += f"\n全局要求（风格 + 务必遵循的要点）：{gprompt}"
        if name:
            user_text += f"\n角色名字：{name}"
        if arc:
            user_text += f"\n本季大纲：\n{arc}"
        user_text += "\n请写出这个角色的形象 / 性格 / 核心动机。"
        async with agent:
            data = (await agent.run(user_text)).output
        desc = (data.description or "").strip()
        if not desc:
            raise RuntimeError(
                L(
                    lang,
                    "模型未返回角色描述，请重试",
                    "The model returned no character description — please retry",
                )
            )
        char["description"] = desc
        season.characters = chars_to_raw(chars)
        self._save(db, project)
        return desc

    def set_char_image(self, db, project: Project, season: Season, char_id: str, path: str) -> Project:
        """设置/清除某季角色的参考图（文件已由调用方落盘到 data/media；path 为空 = 清除并删旧图）。"""
        chars = chars_from_raw(season.characters)
        for c in chars:
            if c["id"] == char_id:
                old = c.get("image") or ""
                c["image"] = (path or "").strip()
                if old and old != c["image"]:
                    self._rm_media(old)
                season.characters = chars_to_raw(chars)
                season.updated_at = _now()
                self._save(db, project)
                return project
        raise ValueError("角色不存在（Character not found）")

    def _rebuild_chapters(self, db, project: Project, season: Season, plan: list[tuple[str, str]]) -> None:
        """按 [(标题, 主题摘要)] 重建**该季**章节：清空旧章节（清理其媒体）后按序建新的。"""
        for ch in self._season_chapters(db, project, season):
            self._rm_media(ch.media_path)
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

    def save_outline(
        self,
        db,
        project: Project,
        *,
        global_prompt: str | None = None,
        res_width: int | None = 0,
        res_height: int | None = 0,
        auto_score: int | None = None,
        score_min: int | None = None,
        auto_redo: int | None = None,
        stop_on_low: int | None = None,
    ) -> Project:
        """保存总体页手动编辑：全局要求（风格 + 要点）/ 角色设定（多个角色：名字+描述，按 id 保留参考图）/ 默认分辨率 / 评分设置。
        仅更新传入（非 None）的字段；不触碰章节与各季大纲（季按季编辑，见 save_season），
        也不触碰已生成的剧本/媒体（保存不触发生成）。"""
        if global_prompt is not None:
            project.global_prompt = (global_prompt or "").strip()
        if res_width is not None:
            try:
                project.res_width = max(0, int(res_width or 0))
            except (TypeError, ValueError):
                project.res_width = 0
        if res_height is not None:
            try:
                project.res_height = max(0, int(res_height or 0))
            except (TypeError, ValueError):
                project.res_height = 0
        if auto_score is not None:
            project.auto_score = 1 if auto_score else 0
        if score_min is not None:
            try:
                project.score_min = max(0, min(100, int(score_min or 0)))
            except (TypeError, ValueError):
                project.score_min = 60
        if auto_redo is not None:
            project.auto_redo = 1 if auto_redo else 0
        if stop_on_low is not None:
            project.stop_on_low = 1 if stop_on_low else 0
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
        characters: list[dict] | None = None,
        count_min: int | None = None,
        count_max: int | None = None,
        chapters: list[dict] | None = None,
    ) -> Season:
        """保存季（篇章）级编辑：季名 / 季大纲 / 季角色（名字+描述，按 id 保留参考图）/ 章节数量设定 / 每章(标题+摘要)。
        仅更新传入（非 None）的字段；章节按季内序号对账。"""
        if title is not None:
            season.title = (title or "").strip()[:200]
        if arc is not None:
            season.arc = (arc or "").strip()
        if characters is not None:
            existing = {c["id"]: c for c in chars_from_raw(season.characters)}
            new_chars = []
            for item in characters:
                if not isinstance(item, dict):
                    continue
                cid = str(item.get("id") or "").strip() or uuid.uuid4().hex[:12]
                old = existing.get(cid) or {}
                img = (old.get("image") or "").strip()
                if img and not Path(img).is_file():
                    img = ""
                new_chars.append(
                    {
                        "id": cid,
                        "name": str(item.get("name") or "").strip(),
                        "description": str(item.get("description") or "").strip(),
                        "image": img,
                    }
                )
            global_names = {
                (c.get("name") or "").strip()
                for c in chars_from_raw(project.characters)
                if (c.get("name") or "").strip()
            }
            # 季角色只保留“不在全局角色中”的人物；同名全局角色优先。
            new_chars = [c for c in new_chars if (c.get("name") or "").strip() not in global_names]
            kept = {c["id"] for c in new_chars}
            for cid, c in existing.items():
                if cid not in kept and c.get("image"):
                    self._rm_media(c["image"])
            season.characters = chars_to_raw(new_chars)
        if count_min is not None or count_max is not None:
            lo, hi = count_range(
                count_min if count_min is not None else season.count_min,
                count_max if count_max is not None else season.count_max,
            )
            season.count_min, season.count_max = lo, hi
        if chapters is not None:
            existing = self._season_chapters(db, project, season)
            for i, item in enumerate(chapters):
                t = (item.get("title") or "").strip()
                s = (item.get("summary") or "").strip()
                if i < len(existing):
                    if t:
                        existing[i].title = t
                    existing[i].summary = s
                else:
                    base = self._season_base_index(db, project, season) + len(existing)
                    db.add(
                        Chapter(
                            project_id=project.id,
                            season_id=season.id,
                            index=base + (i - len(existing)),
                            title=t or f"第{i + 1}章",
                            summary=s,
                        )
                    )
            for ch in existing[len(chapters) :]:
                self._rm_media(ch.media_path)
                db.delete(ch)
            self._reindex_flat(db, project)
        season.updated_at = _now()
        db.commit()
        db.refresh(season)
        self._save(db, project)
        return season

    async def step_chapters(
        self, db, project: Project, season: Season, lang: str = "zh", count_min: int = 0, count_max: int = 0
    ) -> Project:
        """「章节规划」：依据季大纲/风格/角色 + 章节数量范围（min~max）规划章节（标题 + 主题摘要）。
        会清空该季已有章节/媒体（按大纲重新拆章）。status → chaptered。"""
        self._require_season_arc(season, lang)
        self._require_season_chars(project, season, lang)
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
        """规划第 i 章（共 n 章）：每次只发起一次独立 LLM 请求，返回 (标题, 一句话主题摘要)。
        若本季大纲含「关键剧情节点」，则要求本章落位到对应节点，保证节点均匀覆盖整季。"""
        llm_cfg = self._llm_cfg(db, project, lang)
        chars = chars_to_text(self._combined_chars(db, project, season))
        gprompt = (project.global_prompt or "").strip()
        arc = self._require_season_arc(season, lang)
        system = (
            "你是分章策划。为故事规划第 i/n 章，只输出本章：标题（简短）+ 一句话主题摘要"
            "（讲清本章发生什么、如何承接前面章节并推进本季大纲）。"
            "若本季大纲给出了「关键剧情节点」，请让本章**落在对应比例的节点上**"
            "（第 i/n 章对应节点序列中约第 ⌈i/n × 节点数⌉ 个），把该节点展开为本章内容；"
            "不要提前消耗后面的节点，也不要跳过。"
        )
        agent = make_agent(model or build_model(llm_cfg), system, output_type=ChapterOut)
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
        return ((data.title or f"第{i}章").strip(), (data.scene or "").strip())

    async def step_chapters_stream(
        self,
        db,
        project: Project,
        season: Season,
        lang: str = "zh",
        count_min: int = 0,
        count_max: int = 0,
        indices: list[int] | None = None,
        mode: str = "replan",
        progress_cb=None,
        chapter_done_cb=None,
        cancel_event=None,
    ) -> Project:
        """「章节规划」逐章版（章节数量：固定值，count_min=count_max=N）：
        - mode='replan'（默认，重做）：indices 省略/空 = 全季重规划（清空该季已有章节/媒体后逐章规划 1..N）；
          indices 非空 = 多选重规划：只重写选中章节的「标题 + 主题摘要」，其余章节与已生成媒体保持不变；
        - mode='append'（新增）：保留已有章节与其媒体，在现有章节末尾之后续规划 N 章（承接前序剧情）。
        status → chaptered。progress_cb(current,total,title) 每章开始前；chapter_done_cb(chapter) 每章规划完成后。"""
        self._require_season_arc(season, lang)
        self._require_season_chars(project, season, lang)
        season.count_min, season.count_max = count_range(count_min, count_max)
        model = build_model(self._llm_cfg(db, project, lang))  # 复用同一模型（连接池），避免逐章重建
        if mode == "append":
            await self._append_chapters(
                db, project, season, lang, model, season.count_max, progress_cb, chapter_done_cb, cancel_event
            )
            project.status = "chaptered"
            self._save(db, project)
            return project
        targets = sorted({int(i) for i in (indices or [])})
        if targets:
            await self._replan_selected(
                db, project, season, lang, targets, model, progress_cb, chapter_done_cb, cancel_event
            )
        else:
            await self._replan_season(
                db, project, season, lang, model, progress_cb, chapter_done_cb, cancel_event
            )
        project.status = "chaptered"
        self._save(db, project)
        return project

    async def _replan_season(
        self,
        db,
        project: Project,
        season: Season,
        lang: str,
        model,
        progress_cb,
        chapter_done_cb,
        cancel_event=None,
    ) -> None:
        """全季重规划：清空该季旧章节/媒体后按大纲重新拆章（先定总章数，再逐章规划）。"""
        self._rebuild_chapters(db, project, season, [])  # 清空该季旧章节/媒体，随后逐个补入
        n = await self._plan_chapter_count(
            db, project, season, lang, season.count_min, season.count_max, model=model
        )
        # base = 所有前序季（季号 < 本季）的章节总数：本季新章紧接「前序季末尾」继续编号
        # （旧实现只算紧邻上一季的章数，第 3 季起会与更前面的季撞号）
        base = self._season_base_index(db, project, season)
        prior: list[tuple[str, str]] = []
        for i in range(1, n + 1):
            if cancel_event is not None and cancel_event.is_set():
                raise JobCancelled()
            if progress_cb:
                await progress_cb(i, n, f"第{i}章")
            title, summary = await self._plan_one_chapter(db, project, season, lang, i, n, prior, model=model)
            prior.append((title, summary))
            ch = Chapter(
                project_id=project.id, season_id=season.id, index=base + i - 1, title=title, summary=summary
            )
            db.add(ch)
            db.commit()
            db.refresh(ch)
            if chapter_done_cb:
                await chapter_done_cb(ch)
        # 收尾统一重排扁平序号：本方法逐章插入且中途提交，后续季（季号 > 本季）的旧序号
        # 可能已与新章冲突，须像 _rebuild_chapters 一样在末尾重排一次（旧实现漏了这步）。
        self._reindex_flat(db, project)

    async def _replan_selected(
        self,
        db,
        project: Project,
        season: Season,
        lang: str,
        indices: list[int],
        model,
        progress_cb,
        chapter_done_cb,
        cancel_event=None,
    ) -> None:
        """多选重规划：按季内序号就地重写选中章节的标题 + 主题摘要；其余章节、提示词与已生成媒体都不动。"""
        chapters = self._season_chapters(db, project, season)
        n = len(chapters)
        targets = [i for i in indices if 0 <= i < n]
        for pos, idx in enumerate(targets, start=1):
            if cancel_event is not None and cancel_event.is_set():
                raise JobCancelled()
            if progress_cb:
                await progress_cb(pos, len(targets), f"第{idx + 1}章")
            # 承接上下文：前面章节（含未选中的）按序传入，规划结果与全季剧情保持连贯
            prior = [(c.title, c.summary) for c in chapters[:idx]]
            title, summary = await self._plan_one_chapter(
                db, project, season, lang, idx + 1, n, prior, model=model
            )
            ch = chapters[idx]
            ch.title, ch.summary = title, summary
            self._snapshot(db, ch, ch.summary)
            db.commit()
            db.refresh(ch)
            if chapter_done_cb:
                await chapter_done_cb(ch)

    async def _append_chapters(
        self,
        db,
        project: Project,
        season: Season,
        lang: str,
        model,
        count: int,
        progress_cb,
        chapter_done_cb,
        cancel_event=None,
    ) -> None:
        """新增章节：保留现有章节与其媒体，在现有章节末尾之后续规划 count 章（每章承接前序剧情）。"""
        chapters = self._season_chapters(db, project, season)
        existing = len(chapters)
        base = self._season_base_index(db, project, season)
        prior: list[tuple[str, str]] = [(c.title, c.summary) for c in chapters]
        for k in range(1, count + 1):
            if cancel_event is not None and cancel_event.is_set():
                raise JobCancelled()
            if progress_cb:
                await progress_cb(k, count, f"第{existing + k}章")
            title, summary = await self._plan_one_chapter(
                db, project, season, lang, existing + k, existing + count, prior, model=model
            )
            prior.append((title, summary))
            ch = Chapter(
                project_id=project.id,
                season_id=season.id,
                index=base + existing + k - 1,
                title=title,
                summary=summary,
            )
            db.add(ch)
            db.commit()
            db.refresh(ch)
            if chapter_done_cb:
                await chapter_done_cb(ch)
        # 章号可能与后续季旧序号冲突，末尾统一重排扁平序号（同 _replan_season）
        self._reindex_flat(db, project)

    # ---------------- 阶段 3+：文档导入（txt / md / pdf / docx） ----------------
    def _import_system(self) -> str:
        """文档拆章提示词：只做结构化拆分，不改写剧情。"""
        return (
            "你是资深漫画编剧。用户会给出一段小说 / 剧本正文，请按剧情自然转折拆成若干「章」："
            "每章给出不超过 20 字的标题与 2–3 句剧情摘要（不超过 150 字）。"
            "必须按原文顺序、不遗漏情节、不自行创作；只输出结构化结果。"
        )

    async def _parse_import_chunk(
        self, db, project: Project, season: Season, lang: str, chunk: str, prior: list[tuple[str, str]], model
    ) -> list[dict]:
        """解析一块正文 → 若干章（带前文标题衔接上下文）。"""
        ctx = "\n".join(f"- {t}：{(s or '')[:60]}" for t, s in prior[-12:]) or "（无，这是开头部分）"
        user = (
            f"【已有章节（按顺序，供承接上下文）】\n{ctx}\n\n"
            f"【待拆分正文】\n{chunk}\n\n"
            "请按顺序输出这段正文对应的章节列表（标题 + 摘要）。"
        )
        agent = make_agent(model, self._import_system(), output_type=ImportOut)
        async with agent:
            data = (await agent.run(user)).output
        out: list[dict] = []
        for item in data.chapters:
            title = (item.title or "").strip()[:200]
            summary = (item.summary or "").strip()[:1000]
            if not title and not summary:
                continue
            out.append({"title": title or f"第{len(prior) + len(out) + 1}章", "summary": summary})
        if not out:
            # 模型没按结构输出：整段兜底为一章，标题取首个非空行
            first = next((ln.strip() for ln in chunk.splitlines() if ln.strip()), "")
            out = [{"title": first[:40] or "导入章节", "summary": chunk.strip()[:300]}]
        return out

    async def import_chapters_preview(
        self,
        db,
        project: Project,
        season: Season,
        filename: str,
        data: bytes,
        lang: str = "zh",
        progress_cb=None,
        item_cb=None,
        cancel_event=None,
    ) -> list[dict]:
        """文档 → 拆章预览（**不落库**）：返回 [{title, summary}]；每解析出一章经 item_cb 实时回调。"""
        from .doc_text import extract_text, split_chunks

        text = extract_text(filename, data, lang)
        chunks = split_chunks(text)
        llm_cfg = self._llm_cfg(db, project, lang)
        model = build_model(llm_cfg)
        prior: list[tuple[str, str]] = [
            (c.title, c.summary) for c in self._season_chapters(db, project, season)
        ]
        items: list[dict] = []
        for i, chunk in enumerate(chunks, start=1):
            if cancel_event is not None and cancel_event.is_set():
                raise JobCancelled()
            if progress_cb:
                await progress_cb(i, len(chunks), L(lang, f"第{i}段", f"part {i}"))
            for item in await self._parse_import_chunk(db, project, season, lang, chunk, prior, model):
                items.append(item)
                prior.append((item["title"], item["summary"]))
                if item_cb:
                    await item_cb(item, len(items))
        return items

    def apply_imported_chapters(
        self, db, project: Project, season: Season, chapters, lang: str = "zh"
    ) -> int:
        """把用户确认后的章节追加到所选季末尾（保留已有章节与媒体），返回写入数量。"""
        items: list[tuple[str, str]] = []
        for raw in chapters or []:
            if not isinstance(raw, dict):
                continue
            title = str(raw.get("title") or "").strip()[:200]
            summary = str(raw.get("summary") or "").strip()
            if not title and not summary:
                continue
            items.append((title or L(lang, "导入章节", "Imported chapter"), summary))
        if not items:
            raise ValueError(L(lang, "没有可导入的章节", "No chapters to import"))
        existing = len(self._season_chapters(db, project, season))
        base = self._season_base_index(db, project, season)
        for k, (title, summary) in enumerate(items, start=1):
            db.add(
                Chapter(
                    project_id=project.id,
                    season_id=season.id,
                    index=base + existing + k - 1,
                    title=title,
                    summary=summary,
                )
            )
        db.commit()
        self._reindex_flat(db, project)
        project.status = "chaptered"
        self._save(db, project)
        return len(items)

    def _load_chapters(self, db, project: Project) -> list[Chapter]:
        return db.query(Chapter).filter(Chapter.project_id == project.id).order_by(Chapter.index).all()

    # ---------------- 阶段 4：剧本编写（按章 / 批量） ----------------
    def _script_agent_context(self, db, project: Project, lang: str):
        """剧本生成所需的上下文：LLM 配置 / DrawThings 配置（判断是否图生图提示词风格）。"""
        llm_cfg, dt_cfg = self._configs(db, project, lang)
        return llm_cfg, dt_cfg

    def _script_system(self, project: Project, prompt_lang: str = "en") -> str:
        """剧本/提示词写作的系统提示词（漫画）。prompt_lang 决定出图提示词语言（zh|en）。"""
        pl = "中文" if prompt_lang == "zh" else "英文"
        shot = (
            "漫画：prompt 描述『一页多格漫画』——一张图内含多个分镜格（竖版漫画页），"
            "并让画面带文字（分镜旁白、对白气泡）；构图优先竖版（3:4 或 2:3）。"
            "除对白气泡与旁白外，画面**不得出现任何多余元素**：无字幕条/英文字幕、无水印、无 logo、"
            "无时间码/时钟、无网址或 UI 叠加等与剧情无关的干扰物；"
            "前后章的光影与场景需保持一致稳定（光源方向/时间/地点不得无故跳变）。"
        )
        return (
            "你是编剧兼分镜提示词作者。根据上一章内容和本章场景，"
            f"写本章详细剧本描述（description）和出图/出视频提示词（prompt 用{pl}，保持风格与上一章连贯）。\n"
            f"{shot}\n"
            "分辨率统一由项目总体设定决定，无需决定 width/height（不要在提示词里写具体分辨率）。\n"
            f"根据出图模型和画面内容规划 negative_prompt（{pl}字符串），列出需避免的缺陷；不要排除剧情对白气泡或旁白。若模型不适用负面提示词（如 Qwen-Image 2.1 guidance 蒸馏模型）或无需使用则留空。\n"
            "只输出一个 JSON 对象，包含 description、prompt 与可选的 negative_prompt（都是字符串）；可选高级参数 seed（-1 或 0~4294967295 整数）、guidance（0~50）、strength（0~1）、sampler（以下名称之一："
            + ", ".join(sorted(SAMPLERS))
            + "）。不确定时省略这些高级参数，沿用配置或预设。"
            "description 用一段文字概括本章（即使包含多个分镜，也合成一段文字，不要拆成数组）；"
            f"prompt 为单个{pl}提示词。不要输出数组、Markdown 代码块或任何额外文字。"
        )

    async def _gen_one_script(
        self,
        db,
        project: Project,
        season: Season,
        i: int,
        ch: Chapter,
        chapters: list[Chapter],
        lang: str = "zh",
        model=None,
        extra_prompt: str = "",
    ) -> Chapter:
        """为第 i 章（季内序号）单独写剧本/提示词（供「按章生成」与「批量生成」复用）。
        每次调用只处理一章、只发一次独立 LLM 请求；批量生成由外层逐章循环。
        chapters 为该季的章节列表；i 为季内 0 起序号。model 复用调用方构建的模型（避免逐章重建客户端）。
        extra_prompt：人工「重新生成」时填写的补充修正要求，会作为额外指令交给 LLM 写进 prompt。"""
        llm_cfg, dt_cfg = self._script_agent_context(db, project, lang)
        ctx_len = int(getattr(llm_cfg, "context_length", 0) or 0)
        plang = prompt_language(dt_cfg, "image", lang)  # 漫画章节固定出图 → 用图像模型的提示词语言
        gprompt = (project.global_prompt or "").strip()
        agent = make_agent(
            model or build_model(llm_cfg), self._script_system(project, plang), output_type=_ScriptWithOptions
        )
        prev = chapters[i - 1] if i > 0 else None
        context = ""
        has_ref = False
        if prev:
            context = (
                f"上一章：{clip_for_context(prev.description, ctx_len, 0.25)}{self._ref_score_line(prev)}"
            )
            has_ref = bool((prev.media_path or "").strip())
        else:
            # 季内第 1 章：优先本季封面（若开启）；否则非第一季参考上一季末章；
            # 再否则（第一季且无封面）参考下一章（第 2 章，若已生成）
            season_cover = (season.first_image or "").strip()
            if season.cover_as_first_ref and season_cover and Path(season_cover).is_file():
                context = "本季封面（本季第 1 章视觉基准）：出图会参考本季封面，请保持主角与风格与其一致。"
                has_ref = True
            elif season.number > 1:
                prev_last = self._prev_season_last_chapter(db, project, season)
                if prev_last and prev_last.media_path:
                    context = f"上一季末章：{clip_for_context(prev_last.description, ctx_len, 0.25)}{self._ref_score_line(prev_last)}"
                    has_ref = bool((prev_last.media_path or "").strip())
            elif i + 1 < len(chapters):
                nxt = chapters[i + 1]
                if (nxt.media_path or "").strip():
                    context = f"下一章：{nxt.description}{self._ref_score_line(nxt)}"
                    has_ref = bool((nxt.media_path or "").strip())
        chars = chars_to_text(self._combined_chars(db, project, season))
        base = (ch.summary or ch.description or "").strip() or "（按大纲与上一章自然续写）"
        user = (
            (f"全局要求（风格 + 务必遵循的要点）：{gprompt}\n" if gprompt else "")
            + (f"角色设定（请保持一致）：{chars}\n" if chars else "")
            + f"出图模型：{_model_override(project, 'dt_model_image') or str(getattr(dt_cfg, 'model_image', '') or '').strip() or '未指定'}\n"
            + f"本章主题摘要：{base}\n\n{context}"
        )
        # LLM 只处理文本：参考图仅交给 DrawThings 做图生图，不进入 LLM 上下文。
        if has_ref and ref_image_enabled(dt_cfg, project):
            user += (
                "\n【图生图模式】本章出图会以上一章/本季封面作为参考图（你不会看到图片）。"
                "prompt 必须写成针对参考图的修改指令：先说明需与参考图保持一致的角色外形、服装、画风、"
                "光照与构图，再描述本章的新动作 / 新场景 / 新物件；不要从头重写整个画面。"
            )
        if (extra_prompt or "").strip():
            user += "\n【人工补充修正要求（务必在 prompt 中落实，修正以下画面问题）】" + extra_prompt.strip()
        data = (await agent.run(user)).output
        ch.description = data.description
        ch.prompt = data.prompt
        ch.negative_prompt = (getattr(data, "negative_prompt", "") or "").strip()
        # 非法高级选项逐项忽略，避免一个错误值影响剧本或其余有效选项。
        options = {}
        for key in ("seed", "guidance", "strength", "sampler"):
            value = getattr(data, key, None)
            if value is not None:
                try:
                    options.update(validate_generation_options({key: value}))
                except ValueError:
                    logger.warning("忽略无效生成选项 %s=%r", key, value)
        ch.generation_options = options
        return ch

    def _ref_score_line(self, ch: Chapter) -> str:
        """参考章节评分内容：参考章已评分时，把 LLM 分值+评语附进参考上下文，
        让 LLM 知晓参考基准的评分水平（未评分则不附）。"""
        if ch is None or (ch.score or 0) <= 0:
            return ""
        note = (ch.score_note or "").strip()
        return f"（参考评分 {ch.score} 分" + (f"：{note}" if note else "") + "）"

    # ---------------- 阶段 5：逐章生成画面（出图提示词 + 生图，两步连贯） ----------------
    # ---------------- 自动评分 / LLM 评分 ----------------
    def _score_system(self, project: Project) -> str:
        """自动评分系统提示词（漫画）：对单章生成图按百分制打分。"""
        return (
            "你是漫画制作的美术总监。仅根据文本（场景描述 + 出图提示词）按 100 分制评估，"
            "只输出一个 JSON 对象，字段：score（0-100 整数）与 note（一句话中文评语，不超过 30 字）。\n"
            "评分标准（按权重）：1) 与本章场景描述 / 出图提示词的内容是否相符；"
            "2) 角色一致性（角色外形与既有设定一致）；3) 风格一致性（与全局要求一致）；"
            "4) 画面质量（清晰度、构图、无明显畸变 / 伪影）；5) 漫画分镜结构与画面内文字是否清晰。"
            "除 JSON 外不要输出任何文字。"
        )

    async def _score_chapter(
        self, db, project: Project, season: Season, ch: Chapter, model
    ) -> tuple[int, str]:
        """自动评分：仅用文本（标题/场景/提示词）评估，不把生成图送入 LLM 上下文。"""
        gprompt = (project.global_prompt or "").strip()
        user = (
            f"章节标题：{ch.title}\n"
            f"场景描述：{ch.description or ch.summary or ''}\n"
            f"出图提示词：{ch.prompt}\n"
            f"全局要求（风格 + 务必遵循的要点）：{gprompt}"
            "\n当前仅提供文本信息，请按场景描述与出图提示词评估内容质量与一致性，"
            "输出 JSON：score（0-100 整数）与 note（一句话评语，注明「未看图，按文本评估」）。"
        )
        agent = make_agent(model, self._score_system(project), output_type=ScoreOut)
        async with agent:
            data = (await agent.run(user)).output
        score = max(0, min(100, int(data.score or 0)))
        return score, (data.note or "").strip()[:300]

    async def llm_score_chapter(
        self, db, project: Project, season: Season, index: int, lang: str = "zh"
    ) -> tuple[int, str]:
        """LLM 自动评分：对季内第 index 章调用 LLM 重新评分（与流水线自动评分同款），
        落库分值 + 评语。无生成图 / 评分失败 → ValueError（前端提示）。"""
        ch = self._season_chapters(db, project, season)[index]
        media = (ch.media_path or "").strip()
        if not (media and Path(media).is_file()):
            raise ValueError("本章还没有生成图，无法评分")
        try:
            llm_cfg = self._llm_cfg(db, project, lang)
            model = build_model(llm_cfg)
            score, note = await self._score_chapter(db, project, season, ch, model)
        except ValueError:
            raise
        except Exception as e:
            raise ValueError(f"评分失败：{e}") from e
        ch.score, ch.score_note = score, note
        db.commit()
        self._save(db, project)
        return score, note

    async def step_generate(
        self,
        db,
        project: Project,
        season: Season,
        indices: list[int] | None = None,
        lang: str = "zh",
        progress_cb=None,
        chapter_done_cb=None,
        score_cb=None,
        cancel_event=None,
        extra_prompt: str = "",
    ) -> Project:
        """逐章生成画面（季内）：每章跑完整 2 步——① (重新)生成出图提示词/描述/分辨率 ② 生图/生视频。
        开启「自动评分」时追加第 3 步：0-100 评分；低于阈值且开启「低分自动重做」→ 重新生成（最多 MAX_SCORE_REDO 次）。
        indices: 季内章节序号列表（0 起）；None=该季全部章节。
        季内第 1 章参考：开启「本季封面作为第 1 章参考」→ 本季封面；否则非第一季→上一季末章，第一季→无参考（文生图）。
        其余章沿用上一章媒体。extra_prompt：人工重新生成时填写的补充修正要求（仅单章生成透传）。"""
        dt = self._clients(db, project, lang)
        if cancel_event is not None:
            dt.cancel_event = cancel_event  # 协作式取消：正在跑的生图/生视频尽快停止
        llm_cfg = self._llm_cfg(db, project, lang)
        model = build_model(llm_cfg)  # 复用同一模型（连接池），避免逐章重建
        chapters = self._season_chapters(db, project, season)
        if indices is None:
            targets = list(enumerate(chapters))
        else:
            targets = [(i, chapters[i]) for i in indices if 0 <= i < len(chapters)]
        try:
            for pos, (i, ch) in enumerate(targets, start=1):
                if cancel_event is not None and cancel_event.is_set():
                    raise JobCancelled()
                if progress_cb:
                    await progress_cb(pos, len(targets), ch.title)
                # 自动评分：生成画面后按 0-100 评分；低于阈值且开启「低分自动重做」→ 重新生成（最多 MAX_SCORE_REDO 次）
                # 「低于阈值停止生成」为独立开关：某章低于阈值即停止本批后续生成（0=关闭）
                auto_score = bool(project.auto_score)
                auto_redo = bool(project.auto_redo)
                stop_on_low = bool(project.stop_on_low)
                rounds = 1 + MAX_SCORE_REDO if (auto_score and auto_redo) else 1
                stop_batch = False
                scored_ok = False
                score_min = int(project.score_min or 60)
                script_failed = False
                for rd in range(rounds):
                    if rd:
                        # 上一轮评分低于阈值 → 重做（重新生成提示词 + 画面）
                        if score_cb:
                            await score_cb(ch, None, "redo", rd)
                    # 每章单独一次 LLM 请求（不把多章合并成一次生成），逐章落库、逐章推进进度。
                    # 单章脚本失败不拖垮整批：标记该章错误后继续后续章节，任务照常收尾。
                    try:
                        await self._gen_one_script(
                            db, project, season, i, ch, chapters, lang, model=model, extra_prompt=extra_prompt
                        )
                    except JobCancelled:
                        raise
                    except Exception as exc:
                        logger.warning("第 %s 章脚本生成失败，继续后续章节：%s", i + 1, exc)
                        ch.status = "error"
                        ch.error = str(exc)
                        script_failed = True
                        break
                    # 第 2 步：生图 / 生视频（参考上一章图；季内第 1 章参考上一季末章）
                    if i == 0:
                        season_cover = (season.first_image or "").strip()
                        if season.cover_as_first_ref and season_cover and Path(season_cover).is_file():
                            ref = season_cover
                        elif season.number > 1:
                            prev_last = self._prev_season_last_chapter(db, project, season)
                            ref = prev_last.media_path if (prev_last and prev_last.media_path) else ""
                        else:
                            ref = ""
                    else:
                        prev = chapters[i - 1]
                        ref = prev.media_path if (prev and prev.media_path) else ""
                    try:
                        # 分辨率统一跟随总体设定（不再按章覆盖）
                        w = int(project.res_width or 0)
                        h = int(project.res_height or 0)
                        try:
                            params = validate_generation_options(ch.generation_options or {})
                            params.pop("loras", None)
                        except (ValueError, TypeError):
                            params = {}
                        params["negative_prompt"] = (getattr(ch, "negative_prompt", "") or "").strip()
                        if w and h:
                            params.update({"width": w, "height": h})
                        # 重新生成 / 低分自动重做会覆盖 media_path：先记下旧路径，
                        # 新图落盘成功后再删旧文件（否则每一轮重做都在 data/media 留一份孤儿）。
                        old_media = (ch.media_path or "").strip()
                        ch.media_path = await run_sync(
                            partial(
                                dt.generate_image,
                                (ch.prompt or "").strip() + _COMIC_IMAGE_NOISE_SUFFIX,
                                ref_path=ref,
                                params=params,
                            )
                        )
                        if old_media and old_media != ch.media_path:
                            self._rm_media(old_media)
                        ch.status = "done"
                        ch.error = ""
                        # 记录实际尺寸：请求尺寸可能被吸附到模型原生分辨率档（如 qwen）
                        iw, ih = image_size(ch.media_path)
                        ch.width, ch.height = (iw, ih) if iw and ih else (w, h)
                    except Exception as e:
                        ch.status = "error"
                        ch.error = str(e)
                        break  # 生成失败：不评分、不重做
                    if not auto_score:
                        break  # 未开启自动评分：只生成一次
                    if score_cb:
                        await score_cb(ch, None, "scoring", rd)
                    try:
                        score, note = await self._score_chapter(db, project, season, ch, model)
                        ch.score, ch.score_note = score, note
                        scored_ok = True
                    except Exception as e:
                        ch.score, ch.score_note = 0, str(e)[:300]  # 评分失败不阻塞流程（并说明原因，不重做）
                        db.commit()
                        break  # 评分失败：不重做（避免拿不到分时反复重生成）
                    db.commit()
                    if score_cb:
                        await score_cb(ch, (ch.score or 0), (ch.score_note or ""), rd)
                    if (ch.score or 0) >= score_min:
                        break  # 达到阈值：本章完成
                if script_failed:
                    if chapter_done_cb:
                        await chapter_done_cb(ch)
                    db.commit()
                    continue
                if auto_score and scored_ok and (ch.score or 0) < score_min and stop_on_low:
                    # 「低于阈值停止生成」：本章低于阈值 → 停止本批后续生成
                    stop_batch = True
                    if score_cb:
                        await score_cb(ch, (ch.score or 0), "stopped", rd)
                if chapter_done_cb:
                    await chapter_done_cb(ch)
                db.commit()  # 逐章提交：停止/中断时已完成章节不丢失
                if stop_batch:
                    logger.warning(
                        "第 %s 章评分 %d 低于阈值 %d，按「低于阈值停止」自动停止后续生成",
                        ch.index + 1,
                        ch.score or 0,
                        score_min,
                    )
                    break
        finally:
            # 异常中断（如用户停止）时尽可能提交当前进度（已完成章节 + 本章已有结果）
            try:
                db.commit()
            except Exception:
                try:
                    db.rollback()
                except Exception:
                    pass
        self._save(db, project)
        return project

    # ---------------- 章节字段保存（提示词） ----------------
    def save_chapter_fields(
        self,
        db,
        project: Project,
        season: Season,
        index: int,
        prompt: str,
        negative_prompt: str | None = None,
    ) -> Project:
        """手动编辑季内第 index 章的出图提示词（分辨率统一按总体设定，不再按章覆盖）。"""
        ch = self._season_chapters(db, project, season)[index]
        ch.prompt = (prompt or "").strip()
        if negative_prompt is not None:
            ch.negative_prompt = negative_prompt.strip()
        db.commit()
        self._save(db, project)
        return project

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

    # ---------------- 章节增 / 删 / 排序（季内） ----------------
    def add_chapter(self, db, project: Project, season: Season) -> Chapter:
        """在该季末尾新增一章（标题/主题摘要留空）。"""
        chapters = self._season_chapters(db, project, season)
        base = self._season_base_index(db, project, season) + len(chapters)
        ch = Chapter(project_id=project.id, season_id=season.id, index=base, title="新章节", summary="")
        db.add(ch)
        db.commit()
        self._reindex_flat(db, project)
        db.commit()
        self._save(db, project)
        return ch

    def delete_chapter(self, db, project: Project, season: Season, index: int) -> Project:
        """删除季内第 index 章（连同清理其媒体文件），其余章节重新编号。"""
        chapters = self._season_chapters(db, project, season)
        ch = chapters[index]
        self._rm_media(ch.media_path)
        db.delete(ch)
        db.commit()
        self._reindex_flat(db, project)
        db.commit()
        self._save(db, project)
        return project

    def delete_chapters(
        self, db, project: Project, season: Season, indices: list[int] | None = None
    ) -> Project:
        """批量删除季内章节（连同清理其媒体文件），其余章节重新编号。
        indices=None 表示删除该季全部章节（保留季本身）。"""
        chapters = self._season_chapters(db, project, season)
        targets = (
            list(enumerate(chapters))
            if indices is None
            else [(i, chapters[i]) for i in indices if 0 <= i < len(chapters)]
        )
        for _, ch in targets:
            self._rm_media(ch.media_path)
            db.delete(ch)
        db.commit()
        self._reindex_flat(db, project)
        db.commit()
        self._save(db, project)
        return project

    def clear_chapters(
        self, db, project: Project, season: Season, indices: list[int] | None = None
    ) -> Project:
        """清空季内章节的产物：清掉出图提示词、评分与已生成画面/视频（删除媒体文件、重置状态）。
        保留标题 / 摘要 / 剧本描述等文字。indices=None 表示该季全部章节。"""
        chapters = self._season_chapters(db, project, season)
        targets = (
            list(enumerate(chapters))
            if indices is None
            else [(i, chapters[i]) for i in indices if 0 <= i < len(chapters)]
        )
        for _, ch in targets:
            self._rm_media(ch.media_path)
            ch.media_path = ""
            ch.prompt = ""
            ch.negative_prompt = ""
            ch.score = 0
            ch.score_note = ""
            ch.status = "pending"
            ch.error = ""
        db.commit()
        self._save(db, project)
        return project

    def move_chapter(self, db, project: Project, season: Season, index: int, direction: str) -> Project:
        """上移 / 下移季内第 index 章（direction: up/down），交换后重新编号。"""
        chapters = self._season_chapters(db, project, season)
        j = index - 1 if direction == "up" else index + 1
        if not (0 <= j < len(chapters)) or j == index:
            return project
        chapters[index], chapters[j] = chapters[j], chapters[index]
        self._reindex_flat(db, project)
        db.commit()
        self._save(db, project)
        return project

    # ---------------- 首图 ----------------
    def set_first_image_path(self, db, project: Project, path: str) -> Project:
        """记录封面路径（文件已由调用方落盘到 data/media），并把该图存为原图（叠字每次从原图重绘）。"""
        project.first_image = (path or "").strip()
        project.first_image_base = self._snapshot_base(project.first_image)
        self._save(db, project)
        return project

    @staticmethod
    def _snapshot_base(path: str) -> str:
        """把封面复制一份作为「原图」（无叠字）并返回其路径；path 无效返回 ''。"""
        p = Path(path or "")
        if not p.is_file():
            return ""
        base = p.with_name(f"{p.stem}_base{p.suffix}")
        if base.resolve() != p.resolve():
            shutil.copy(p, base)
        return str(base)

    def _base_or_snapshot(self, display: str, base: str) -> str:
        """取原图路径：已有原图直接返回；否则把当前封面存为原图（历史数据兼容）。"""
        b = Path(base or "")
        if b.is_file():
            return str(b)
        return self._snapshot_base(display)

    @staticmethod
    def _restore_base(display: str, base: str) -> None:
        """叠字前先用原图覆盖显示图，保证每次都是从原图重绘（不会越叠越多）。"""
        d, b = Path(display), Path(base or "")
        if b.is_file() and b.resolve() != d.resolve():
            shutil.copy(b, d)

    def set_season_cover_ref(self, db, project: Project, season: Season, enabled: bool) -> Season:
        """设置是否把季封面作为本季第 1 章参考。"""
        season.cover_as_first_ref = bool(enabled)
        season.updated_at = _now()
        self._save(db, project)
        return season

    def overlay_first_image_title(
        self, db, project: Project, lang: str = "zh", opts: dict | None = None
    ) -> Project:
        """把作品标题叠加到现有封面上（可指定位置/字号/样式/颜色）。

        每次从「原图」重新绘制：反复调整参数只会得到最新一次效果，不会层层叠加。
        文件就地覆写，不重新生图。"""
        path = (project.first_image or "").strip()
        if not path or not Path(path).is_file():
            raise ValueError(
                L(lang, "暂无封面，请先生成或上传封面", "No cover yet — generate or upload one first")
            )
        title = (project.title or "").strip()
        if not title:
            raise ValueError(
                L(
                    lang,
                    "作品标题为空，先给作品起个标题再叠加",
                    "The work title is empty — set one first, then overlay",
                )
            )
        base = self._base_or_snapshot(path, project.first_image_base)
        if base:
            project.first_image_base = base
            self._restore_base(path, base)
        self._overlay_title(Path(path), title, **(opts or {}))
        self._save(db, project)
        return project

    def overlay_season_first_image_title(
        self, db, project: Project, season: Season, lang: str = "zh", opts: dict | None = None
    ) -> Season:
        """把季名叠加到现有季封面上（每次从原图重绘，反复调整不叠加）；文件就地覆写，不重新生图。"""
        path = (season.first_image or "").strip()
        if not path or not Path(path).is_file():
            raise ValueError(
                L(
                    lang,
                    "暂无季封面，请先生成或上传季封面",
                    "No season cover yet — generate or upload one first",
                )
            )
        base = self._base_or_snapshot(path, season.first_image_base)
        if base:
            season.first_image_base = base
            self._restore_base(path, base)
        self._overlay_title(Path(path), self._season_label(season, lang), **(opts or {}))
        season.updated_at = _now()
        self._save(db, project)
        return season

    def _overlay_title(
        self,
        path: Path,
        title: str,
        x: float = 0.5,
        y: float = 1 / 3,
        size_pct: float = 8.0,
        style: str = "bold_outline",
        color: tuple = (255, 255, 255),
        band: bool = True,
    ) -> None:
        """在成品图指定位置叠加标题文字（封面自动生成 / 手动叠加共用）。

        - 位置：x / y 为图宽、图高的比例（0~1；默认水平居中、垂直 1/3 处）
        - 字号：size_pct = 最短边百分比（默认 8%），过宽时自动缩到图宽内
        - 样式：bold_outline（加粗+深色描边）/ outline（描边）/ shadow（阴影）/ plain（无）
        - 颜色：color = (r,g,b) 文字颜色；band = 是否画半透明背景底条

        用系统中文字体渲染（保持原文，不翻译）；标题为空或字体缺失时静默跳过，
        不影响生成本身。就地覆写 path 文件。"""
        title = (title or "").strip()
        font_file = _cjk_font_path()
        if not title or not font_file:
            return
        from PIL import ImageDraw, ImageFont

        with Image.open(path) as src:
            img = src.convert("RGBA")  # convert() 产生独立副本，with 结束后仍可用
        w, h = img.size
        size = max(14, int(min(w, h) * float(size_pct) / 100.0))
        font = ImageFont.truetype(font_file, size)
        draw = ImageDraw.Draw(img)
        bbox = draw.textbbox((0, 0), title, font=font)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        while tw > w * 0.98 and size > 10:  # 标题过宽 → 逐级缩字号（最多接近图宽）
            size = int(size * 0.88)
            font = ImageFont.truetype(font_file, size)
            bbox = draw.textbbox((0, 0), title, font=font)
            tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        cx = int(max(0.0, min(1.0, float(x))) * w)
        cy = int(max(0.0, min(1.0, float(y))) * h)
        if band:
            bh = max(size * 19 // 10, 36)
            by = int(max(0, min(cy - bh // 2, h - bh)))
            shade = Image.new("RGBA", (w, bh), (10, 10, 14, 120))
            img.alpha_composite(shade, (0, by))
            draw = ImageDraw.Draw(img)
        px = cx - tw // 2 - bbox[0]
        py = cy - th // 2 - bbox[1]
        col = (int(color[0]), int(color[1]), int(color[2]), 255)
        if style == "shadow":
            off = max(2, size // 12)
            draw.text((px + off, py + off), title, font=font, fill=(0, 0, 0, 170))
            draw.text((px, py), title, font=font, fill=col)
        elif style == "outline":
            draw.text(
                (px, py),
                title,
                font=font,
                fill=col,
                stroke_width=max(1, size // 18),
                stroke_fill=(0, 0, 0, 200),
            )
        elif style == "plain":
            draw.text((px, py), title, font=font, fill=col)
        else:  # bold_outline（默认）：同色描边伪加粗 + 深色外描边
            bold_w = max(2, size // 12)
            draw.text(
                (px, py), title, font=font, fill=col, stroke_width=bold_w + 2, stroke_fill=(0, 0, 0, 200)
            )
            draw.text((px, py), title, font=font, fill=col, stroke_width=bold_w, stroke_fill=col)
        out = img if path.suffix.lower() == ".png" else img.convert("RGB")
        out.save(path)

    async def generate_first_image(
        self, db, project: Project, prompt: str = "", lang: str = "zh", include_title: bool = True
    ) -> Project:
        """用 DrawThings 生成封面（文生图）。

        prompt 为「额外提示词」：基础提示词始终由 LLM 结合项目名称/主题 + 全局要求 + 第一季大纲 +
        角色设定自动撰写，额外提示词原样追加在末尾作为补充（留空 = 只用基础提示词）。
        分辨率统一跟随总体设定（project.res_width × res_height，与章节一致）。
        include_title 为真时在成品图上用 PIL 叠加作品名称（标题保持原文）。
        产物存为 data/media/first_<项目id>.<ext>（可重复生成覆盖）。"""
        llm_cfg, dt_cfg = self._configs(db, project, lang)
        dt = dt_client(dt_cfg, self.data_dir, project)
        pl = "中文" if prompt_language(dt_cfg, "image", lang) == "zh" else "英文"
        extra = (prompt or "").strip()
        gprompt = (project.global_prompt or "").strip()
        system = (
            "你是封面美术提示词作者。请结合项目名称（主题）、全局要求、故事大纲与角色设定，"
            f"写一段详细的封面{pl}提示词（主体角色、场景、构图、光线、氛围、风格关键词）。"
            f"输出 JSON：prompt 和 negative_prompt（{pl}字符串）；按模型适用性规划负面词，模型不适用（如 Qwen-Image 2.1 guidance 蒸馏模型）或无需使用时留空。画面**不得出现任何文字/标题/字幕条/水印/logo/时间码/时钟/网址或 UI 叠加**"
            "（作品名由程序叠加，不要在提示词里加入任何文字渲染要求）；光影与场景保持一致稳定。"
        )
        agent = make_agent(build_model(llm_cfg), system, output_type=_CoverPrompts)
        user = f"项目名称（主题）：{project.origin}\n出图模型：{_model_override(project, 'dt_model_image') or str(getattr(dt_cfg, 'model_image', '') or '').strip() or '未指定'}"
        if gprompt:
            user += f"\n全局要求（风格 + 务必遵循的要点）：{gprompt}"
        overall = self._overall_arc(db, project)
        if overall:
            user += f"\n故事大纲（第一季主线）：{overall}"
        chars_text = chars_to_text(self._first_season_chars(db, project))
        if chars_text:
            user += f"\n角色设定：{chars_text}"
        async with agent:
            cover_prompts = (await agent.run(user)).output
            base = (cover_prompts.prompt or "").strip()
        # 额外提示词原样追加在末尾（基础提示词在前，补充词只作追加）
        prompt = f"{base}, {extra}" if base and extra else (base or extra)
        if not prompt:
            raise RuntimeError(
                L(
                    lang,
                    "未能获得封面提示词（LLM 无输出），请稍后重试",
                    "Could not obtain a cover prompt (empty LLM output) — please retry",
                )
            )
        # 分辨率统一跟随总体设定（与章节生成一致）
        w = int(project.res_width or 0)
        h = int(project.res_height or 0)
        params = {"width": w, "height": h} if (w and h) else {}
        params["negative_prompt"] = (cover_prompts.negative_prompt or "").strip()
        # Draw Things 生图为同步阻塞调用：放线程池，避免长时间占用事件循环
        path = await run_sync(partial(dt.generate_image, prompt + _COMIC_IMAGE_NOISE_SUFFIX, params=params))
        media_dir = Path(self.data_dir) / "media"
        dest = media_dir / f"first_{project.id}{Path(path).suffix or '.png'}"
        if Path(path).resolve() != dest.resolve():
            shutil.move(str(path), str(dest))
        # 原图留底（无叠字）：叠字每次都从原图重绘
        old_base = project.first_image_base or ""
        project.first_image_base = self._snapshot_base(str(dest))
        if old_base and Path(old_base).name != Path(project.first_image_base or "").name:
            self._rm_media(old_base)  # 重新生成后旧原图不再使用（扩展名可能变化）
        if include_title:
            # 勾选「包含标题」：生成后用 PIL 叠加作品名称（纯本地快速操作，无需进线程池）
            self._overlay_title(dest, project.title)
        project.first_image = str(dest)
        self._save(db, project)
        return project

    # ---------------- 季封面 ----------------
    def set_season_first_image_path(self, db, project: Project, season: Season, path: str) -> Season:
        """记录季封面路径（文件已由调用方落盘到 data/media），并把该图存为原图（叠字每次从原图重绘）。"""
        season.first_image = (path or "").strip()
        season.first_image_base = self._snapshot_base(season.first_image)
        season.updated_at = _now()
        self._save(db, project)
        return season

    @staticmethod
    def _season_label(season: Season, lang: str = "zh") -> str:
        """季名展示：有季名用季名，否则回退「第N季 / Season N」."""
        return (season.title or "").strip() or L(lang, f"第{season.number}季", f"Season {season.number}")

    async def generate_season_first_image(
        self,
        db,
        project: Project,
        season: Season,
        prompt: str = "",
        lang: str = "zh",
        include_title: bool = True,
    ) -> Season:
        """用 DrawThings 生成季封面（文生图）。

        prompt 为「额外提示词」：基础提示词始终由 LLM 结合项目名称/主题 + 全局要求 + 第 1 季角色与
        季标题/季大纲/季新增角色自动撰写，额外提示词原样追加在末尾作为补充（留空 = 只用基础提示词）。
        分辨率统一跟随总体设定（project.res_width × res_height，与章节一致）。
        include_title 为真时在成品图上用 PIL 叠加季名（季名为空回退「第N季」，标题保持原文）。
        产物存为 data/media/seasonfirst_<季id>.<ext>（可重复生成覆盖）。"""
        llm_cfg, dt_cfg = self._configs(db, project, lang)
        dt = dt_client(dt_cfg, self.data_dir, project)
        pl = "中文" if prompt_language(dt_cfg, "image", lang) == "zh" else "英文"
        extra = (prompt or "").strip()
        gprompt = (project.global_prompt or "").strip()
        system = (
            "你是封面美术提示词作者。请结合项目名称（主题）、全局要求、角色设定与本季标题/大纲，"
            f"写一段详细的季封面{pl}提示词（主体角色、场景、构图、光线、氛围、风格关键词）。"
            f"输出 JSON：prompt 和 negative_prompt（{pl}字符串）；按模型适用性规划负面词，模型不适用（如 Qwen-Image 2.1 guidance 蒸馏模型）或无需使用时留空。画面**不得出现任何文字/标题/字幕条/水印/logo/时间码/时钟/网址或 UI 叠加**"
            "（季名由程序叠加，不要在提示词里加入任何文字渲染要求）；光影与场景保持一致稳定。"
        )
        agent = make_agent(build_model(llm_cfg), system, output_type=_CoverPrompts)
        user = f"项目名称（主题）：{project.origin}\n出图模型：{_model_override(project, 'dt_model_image') or str(getattr(dt_cfg, 'model_image', '') or '').strip() or '未指定'}"
        if gprompt:
            user += f"\n全局要求（风格 + 务必遵循的要点）：{gprompt}"
        chars_text = chars_to_text(self._combined_chars(db, project, season))
        if chars_text:
            user += f"\n角色设定：{chars_text}"
        user += f"\n本季：{self._season_label(season, lang)}"
        if (season.arc or "").strip():
            user += f"\n季大纲：{season.arc.strip()}"
        async with agent:
            cover_prompts = (await agent.run(user)).output
            base = (cover_prompts.prompt or "").strip()
        # 额外提示词原样追加在末尾（基础提示词在前，补充词只作追加）
        prompt = f"{base}, {extra}" if base and extra else (base or extra)
        if not prompt:
            raise RuntimeError(
                L(
                    lang,
                    "未能获得季封面提示词（LLM 无输出），请稍后重试",
                    "Could not obtain a season cover prompt (empty LLM output) — please retry",
                )
            )
        # 分辨率统一跟随总体设定（与章节生成一致）
        w = int(project.res_width or 0)
        h = int(project.res_height or 0)
        params = {"width": w, "height": h} if (w and h) else {}
        params["negative_prompt"] = (cover_prompts.negative_prompt or "").strip()
        # Draw Things 生图为同步阻塞调用：放线程池，避免长时间占用事件循环
        path = await run_sync(partial(dt.generate_image, prompt + _COMIC_IMAGE_NOISE_SUFFIX, params=params))
        media_dir = Path(self.data_dir) / "media"
        dest = media_dir / f"seasonfirst_{season.id}{Path(path).suffix or '.png'}"
        if Path(path).resolve() != dest.resolve():
            shutil.move(str(path), str(dest))
        # 原图留底（无叠字）：叠字每次都从原图重绘
        old_base = season.first_image_base or ""
        season.first_image_base = self._snapshot_base(str(dest))
        if old_base and Path(old_base).name != Path(season.first_image_base or "").name:
            self._rm_media(old_base)
        if include_title:
            # 勾选「包含标题」：生成后用 PIL 叠加季名（纯本地快速操作，无需进线程池）
            self._overlay_title(dest, self._season_label(season, lang))
        season.first_image = str(dest)
        season.updated_at = _now()
        self._save(db, project)
        return season

    # ---------------- 导出（ZIP / PDF） ----------------
    def _safe_name(self, project: Project) -> str:
        """导出文件名主干：必须过 safe_file_base —— title/origin 是任意用户文本
        （rename 接口只挡空串），直接拼进写入路径会出现 ../../ 的路径穿越。"""
        return safe_file_base(project.title or project.origin or "", project.id)[:40]

    def export_zip(self, db, project: Project, season: Season | None = None) -> tuple[str, str]:
        """导出 ZIP：大纲/角色/各章剧本文本 + 媒体（图/视频）+ 首图。
        season 非空时仅导出该季章节（文件名带 S<季号> 后缀）。返回 (zip 绝对路径, 文件名)。"""
        chapters = (
            self._season_chapters(db, project, season)
            if season is not None
            else self._load_chapters(db, project)
        )
        export_dir = Path(self.data_dir) / "exports"
        export_dir.mkdir(parents=True, exist_ok=True)
        base = f"{self._safe_name(project)}_{project.id}"
        if season is not None:
            base = f"{base}_S{season.number}"
        fname = f"{base}.zip"
        zpath = export_dir / fname
        # 季封面（总体导出 = 全部季；单季导出 = 仅该季）
        seasons_all = (
            [season]
            if season is not None
            else db.query(Season).filter(Season.project_id == project.id).order_by(Season.number).all()
        )
        cover_lines = []
        if project.first_image and Path(project.first_image).is_file():
            cover_lines.append(f"项目封面：media/00_first_{Path(project.first_image).name}")
        for s in seasons_all:
            if s.first_image and Path(s.first_image).is_file():
                cover_lines.append(
                    f"第{s.number}季封面：media/00_first_S{s.number}_{Path(s.first_image).name}"
                )
        scope_line = (
            (f"导出范围：第{season.number}季" + (f"（{season.title}）" if season.title else "") + "\n")
            if season is not None
            else ""
        )
        readme = (
            f"标题：{project.title}\n类型：{project.kind}\n项目名称（主题）：{project.origin}\n"
            + scope_line
            + f"全局要求：{project.global_prompt or ''}\n"
            f"默认分辨率：{project.res_width}×{project.res_height}\n"
            + (("\n".join(cover_lines) + "\n") if cover_lines else "")
        )
        # 各季大纲 + 各季角色（已无项目层总纲 / 核心角色；剧情与人物依据均在季上）
        for s in seasons_all:
            label = f"第{s.number}季" + (f"（{s.title}）" if s.title else "")
            if (s.arc or "").strip():
                readme += f"\n{label}大纲：\n{s.arc.strip()}\n"
            s_chars = chars_from_raw(s.characters)
            if s_chars:
                readme += f"\n{label}角色：\n{chars_to_text(s_chars)}\n"
        # 角色参考图：角色只挂在季上，故收集**各季**角色的 image（原先此处引用了
        # 未定义的 chars，导出 ZIP 必然抛 NameError）
        all_chars = [c for s in seasons_all for c in chars_from_raw(s.characters)]
        with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("README.txt", readme.encode("utf-8"))
            # 封面排最前（README 之后）：项目封面 + 各季封面
            if project.first_image and Path(project.first_image).is_file():
                z.write(project.first_image, f"media/00_first_{Path(project.first_image).name}")
            for s in seasons_all:
                if s.first_image and Path(s.first_image).is_file():
                    z.write(s.first_image, f"media/00_first_S{s.number}_{Path(s.first_image).name}")
            for c in all_chars:
                img = (c.get("image") or "").strip()
                if img and Path(img).is_file():
                    z.write(img, f"media/char_{Path(img).name}")
            for i, ch in enumerate(chapters):
                chap_txt = (
                    f"标题：{ch.title}\n主题摘要：{ch.summary}\n剧本：{ch.description}\n"
                    f"提示词：{ch.prompt}\n分辨率：{ch.width}×{ch.height}\n媒体：{ch.media_path}\n"
                )
                z.writestr(f"chapters/{i:02d}.txt", chap_txt.encode("utf-8"))
                if ch.media_path and Path(ch.media_path).is_file():
                    z.write(ch.media_path, f"media/{i:02d}_{Path(ch.media_path).name}")
        return str(zpath), fname

    def export_pdf(self, db, project: Project, season: Season | None = None) -> tuple[str, str]:
        """导出 PDF（漫画）：把各章图片按顺序拼成多页 PDF。
        season 非空时仅导出该季章节（文件名带 S<季号> 后缀）。返回 (pdf 路径, 文件名)。"""
        chapters = (
            self._season_chapters(db, project, season)
            if season is not None
            else self._load_chapters(db, project)
        )

        def _load_img(p: str) -> Image.Image | None:
            p = (p or "").strip()
            if p and Path(p).is_file() and Path(p).suffix.lower() in (".png", ".jpg", ".jpeg"):
                with Image.open(p) as im:  # 及时关闭文件句柄；convert 产生独立图像
                    img = im.convert("RGB")
                    # 导出是「阅读排版」用途：最长边压到 1600 足够，避免 200 章 × 2K
                    # 全量常驻内存（~2.4GB 级），PDF 体积也小一个量级
                    if max(img.size) > 1600:
                        img.thumbnail((1600, 1600))
                    return img
            return None

        # 封面页排最前：项目封面 + 各季封面（总体导出 = 全部季；单季导出 = 仅该季）
        seasons_all = (
            [season]
            if season is not None
            else db.query(Season).filter(Season.project_id == project.id).order_by(Season.number).all()
        )
        imgs = []
        if (cover := _load_img(project.first_image)) is not None:
            imgs.append(cover)
        for s in seasons_all:
            if (simg := _load_img(s.first_image)) is not None:
                imgs.append(simg)
        for ch in chapters:
            if (im := _load_img(ch.media_path)) is not None:
                imgs.append(im)
        if not imgs:
            raise ValueError("没有可导出的图片")
        if len(imgs) > 150:
            # 几百页 PDF 一次性拼会长时间占住线程池 + 紧绑定内存：提示分季导出
            raise ValueError(f"导出图片过多（{len(imgs)} 张），请在「季」维度导出（单季导出上限放得更宽）")
        export_dir = Path(self.data_dir) / "exports"
        export_dir.mkdir(parents=True, exist_ok=True)
        base = f"{self._safe_name(project)}_{project.id}"
        if season is not None:
            base = f"{base}_S{season.number}"
        fname = f"{base}.pdf"
        ppath = export_dir / fname
        save_images_pdf(imgs, ppath)  # 通用原语：图片列表 → 多页 PDF（业务侧只组织图与文件名）
        return str(ppath), fname
