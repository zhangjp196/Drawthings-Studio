"""小说项目 API 路由（/api/novels/*）：仅小说走向。

- 只调用小说流水线（pipeline_novel），无 kind 分支
- 与漫画/短剧两条线完全独立（见 AGENTS.md）；小说不使用 DrawThings
- 设计约定：三条项目线刻意分成独立路由（便于分开开发维护），请勿合并 / 勿抽共享基座"""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from sqlalchemy import func
from sqlalchemy.orm import Session

from config import data_dir
from config_store import ConfigStore
from db import SessionLocal, get_db
from i18n import L
from models import BibleEntry, CanvasIdea, Chapter, ChapterVersion, Project, ProjectJob, Season
from services import events as E
from services import jobs, task_manager
from services.api_common import _clamp_page, _json_body, _lang, _llm_view, _project_view
from services.api_tasks import project_job_snapshot
from services.jobs import JobCancelled
from services.media_files import export_text
from services.pipeline import _now
from services.pipeline_novel import NovelPipeline

router = APIRouter(prefix="/api/novels", tags=["novel"])

novel = NovelPipeline(data_dir)  # 小说线独立单例（不经 comic/drama 门面）


def _novel_project(db: Session, project_id: str, lang: str) -> Project:
    """取小说项目：不存在或类型不符（跨命名空间访问）→ 404。"""
    project = novel.get(db, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    return project


def _novel_chapter_view(ch) -> dict:
    """小说章节视图：正文（content）替代漫画的描述/提示词/媒体字段。"""
    return {
        "index": ch.index,
        "season_id": ch.season_id or "",
        "title": ch.title or "",
        "summary": ch.summary or "",
        "content": ch.content or "",
        "status": ch.status,
        "error": ch.error or "",
        "x": ch.x or 0,
        "y": ch.y or 0,
    }


# ---------------- 项目 ----------------


@router.post("")
async def novel_create(request: Request, db: Session = Depends(get_db)):
    """创建小说创作：只需**模型（LLM 配置）**与**项目名称**（小说不使用 DrawThings）。"""
    lang = _lang(request)
    body = await _json_body(request)
    name = str(body.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail=L(lang, "请填写项目名称", "Please enter a project name"))
    cs = ConfigStore(db)
    llm_cfg = cs.get_llm(str(body.get("llm_config_id") or ""))
    if llm_cfg is None:
        raise HTTPException(status_code=400, detail=L(lang, "请选择模型", "Please select a model"))
    project = novel.create(db, name, llm_cfg.id, title=name)
    return {"id": project.id}


@router.get("")
def projects_list(
    db: Session = Depends(get_db),
    page: int = 1,
    size: int = 10,
    status: str = "",
    q: str = "",
    sort: str = "desc",
):
    """小说创作列表：状态/关键词筛选 + 排序 + 分页（与漫画/短剧列表同构）。"""
    page, size = _clamp_page(page, size)
    rows, total = novel.list_projects(db, q.strip(), status or None, sort, size, (page - 1) * size)
    page_ids = [p.id for p in rows]
    counts: dict = {}
    words: dict = {}
    if page_ids:
        counts = dict(
            db.query(Chapter.project_id, func.count(Chapter.id))
            .filter(Chapter.project_id.in_(page_ids))
            .group_by(Chapter.project_id)
            .all()
        )
        words = dict(
            db.query(Chapter.project_id, func.coalesce(func.sum(func.length(Chapter.content)), 0))
            .filter(Chapter.project_id.in_(page_ids))
            .group_by(Chapter.project_id)
            .all()
        )
    return {
        "projects": [_project_view(p, counts.get(p.id, 0), words.get(p.id, 0)) for p in rows],
        "total": total,
        "page": page,
        "size": size,
        "total_pages": (total + size - 1) // size if total else 1,
    }


@router.post("/{project_id}/rename")
async def project_rename(request: Request, project_id: str, db: Session = Depends(get_db)):
    """重命名项目（改作品标题）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _novel_project(db, project_id, lang)
    name = str(body.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail=L(lang, "请填写项目名称", "Please enter a project name"))
    project.title = name[:200]
    novel._save(db, project)
    return {"ok": True}


@router.post("/{project_id}/delete")
def project_delete(request: Request, project_id: str, db: Session = Depends(get_db)):
    """删除项目：连同各季与章节（小说无媒体文件）。"""
    lang = _lang(request)
    project = _novel_project(db, project_id, lang)
    novel.delete_project(db, project)
    return {"ok": True}


@router.get("/{project_id}")
def project_view(request: Request, project_id: str, db: Session = Depends(get_db)):
    """项目详情：项目信息 + 各季（大纲/章数设定）+ 章节（含正文）+ 可选模型配置。"""
    lang = _lang(request)
    project = _novel_project(db, project_id, lang)
    novel.ensure_first_season(db, project)  # 保证存在第一季
    cs = ConfigStore(db)
    llm_cfg = cs.get_llm(project.llm_config_id)
    chapters = db.query(Chapter).filter(Chapter.project_id == project.id).order_by(Chapter.index).all()
    return {
        "project": {
            "id": project.id,
            "kind": project.kind,
            "title": project.title or "",
            "origin": project.origin,
            "status": project.status,
            "global_prompt": project.global_prompt or "",
            "llm_config_id": project.llm_config_id,
            "llm_name": llm_cfg.name if llm_cfg else L(lang, "未知配置", "Unknown config"),
            "created_at": project.created_at,
            "updated_at": project.updated_at,
        },
        "seasons": [
            {
                "id": s.id,
                "number": s.number,
                "title": s.title or "",
                "arc": s.arc or "",
                "count_min": s.count_min or 0,
                "count_max": s.count_max or 0,
            }
            for s in novel._load_seasons(db, project)
        ],
        "chapters": [_novel_chapter_view(ch) for ch in chapters],
        "ideas": _ideas_view(db, project.id),
        "bible": _bible_view(db, project.id),
        "llm_configs": [_llm_view(c) for c in cs.list_llm()],
    }


@router.post("/{project_id}/config")
async def project_config(request: Request, project_id: str, db: Session = Depends(get_db)):
    """保存项目设置：标题 / 全局要求 / 模型（小说不使用 DrawThings）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _novel_project(db, project_id, lang)
    if body.get("title") is not None:
        project.title = str(body.get("title") or "").strip()[:200]
    if body.get("global_prompt") is not None:
        project.global_prompt = str(body.get("global_prompt") or "").strip()
    if body.get("llm_config_id"):
        cs = ConfigStore(db)
        llm_cfg = cs.get_llm(str(body.get("llm_config_id")))
        if llm_cfg is None:
            raise HTTPException(status_code=400, detail=L(lang, "模型配置不存在", "LLM config not found"))
        project.llm_config_id = llm_cfg.id
    novel._save(db, project)
    return {"ok": True}


# ---------------- 季（篇章） ----------------


@router.post("/{project_id}/seasons")
async def season_add(request: Request, project_id: str, db: Session = Depends(get_db)):
    """新增一季。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _novel_project(db, project_id, lang)
    season = novel.add_season(db, project, str(body.get("title") or ""))
    return {"id": season.id}


@router.patch("/{project_id}/seasons/{season_id}")
async def season_update(request: Request, project_id: str, season_id: str, db: Session = Depends(get_db)):
    """保存季级编辑：季名 / 季大纲 / 章节数量设定 / 每章(标题+摘要+正文)。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _novel_project(db, project_id, lang)
    season = novel._get_season(db, project, season_id)
    if season is None:
        raise HTTPException(status_code=404, detail=L(lang, "季不存在", "Season not found"))
    raw = body.get("chapters")
    chapters = None
    if isinstance(raw, list):
        chapters = []
        for c in raw:
            if not isinstance(c, dict):
                continue
            item = {"title": str(c.get("title") or ""), "summary": str(c.get("summary") or "")}
            if "content" in c:  # 正文手改：仅在显式传入时覆盖（避免误清空已生成正文）
                item["content"] = str(c.get("content") or "")
            chapters.append(item)
    try:
        novel.save_season(
            db,
            project,
            season,
            title=body.get("title"),
            arc=body.get("arc"),
            count_min=body.get("count_min"),
            count_max=body.get("count_max"),
            chapters=chapters,
        )
    except Exception as e:
        raise HTTPException(status_code=400, detail=L(lang, f"保存季失败：{e}", f"Save season failed: {e}"))
    return {"ok": True}


@router.delete("/{project_id}/seasons/{season_id}")
def season_delete(request: Request, project_id: str, season_id: str, db: Session = Depends(get_db)):
    """删除一季：连同其章节；剩余季重排季号。"""
    lang = _lang(request)
    project = _novel_project(db, project_id, lang)
    try:
        novel.delete_season(db, project, season_id)
    except ValueError:
        raise HTTPException(status_code=404, detail=L(lang, "季不存在", "Season not found"))
    return {"ok": True}


# ---------------- 同步步骤（季大纲 / 分章规划） ----------------


@router.post("/{project_id}/chapters/{index}/position")
async def chapter_position(request: Request, project_id: str, index: int, db: Session = Depends(get_db)):
    """画布节点坐标持久化（body: {x, y}）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _novel_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    ch = db.query(Chapter).filter(Chapter.project_id == project.id, Chapter.index == index).first()
    if ch is None:
        raise HTTPException(status_code=404, detail=L(lang, "章节不存在", "Chapter not found"))
    ch.x = float(body.get("x") or 0)
    ch.y = float(body.get("y") or 0)
    db.commit()
    return {"ok": True, "index": index, "x": ch.x, "y": ch.y}


# ---------------- 章节版本历史 ----------------


@router.get("/{project_id}/chapters/{index}/versions")
async def chapter_versions(request: Request, project_id: str, index: int, db: Session = Depends(get_db)):
    """章节版本历史（新→旧）。"""
    lang = _lang(request)
    project = _novel_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    ch = db.query(Chapter).filter(Chapter.project_id == project.id, Chapter.index == index).first()
    if ch is None:
        raise HTTPException(status_code=404, detail=L(lang, "章节不存在", "Chapter not found"))
    versions = (
        db.query(ChapterVersion)
        .filter(ChapterVersion.chapter_id == ch.id)
        .order_by(ChapterVersion.id.desc())
        .all()
    )
    return {"versions": [{"id": v.id, "ts": v.ts or "", "text": v.text or ""} for v in versions]}


@router.post("/{project_id}/chapters/{index}/versions")
async def save_version(request: Request, project_id: str, index: int, db: Session = Depends(get_db)):
    """保存一个版本快照（前端「存版本」/⌘S）。body：`{text}`，省略则取当前正文。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _novel_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    ch = db.query(Chapter).filter(Chapter.project_id == project.id, Chapter.index == index).first()
    if ch is None:
        raise HTTPException(status_code=404, detail=L(lang, "章节不存在", "Chapter not found"))
    text = body.get("text")
    v = ChapterVersion(chapter_id=ch.id, ts=_now(), text=(ch.content if text is None else str(text)))
    db.add(v)
    db.commit()
    return {"ok": True, "id": v.id, "ts": v.ts}


@router.post("/{project_id}/chapters/{index}/versions/{version_id}/restore")
async def restore_version(
    request: Request, project_id: str, index: int, version_id: int, db: Session = Depends(get_db)
):
    """章节回退到指定版本（小说恢复正文）。"""
    lang = _lang(request)
    project = _novel_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    ch = db.query(Chapter).filter(Chapter.project_id == project.id, Chapter.index == index).first()
    if ch is None:
        raise HTTPException(status_code=404, detail=L(lang, "章节不存在", "Chapter not found"))
    v = db.get(ChapterVersion, version_id)
    if v is None or v.chapter_id != ch.id:
        raise HTTPException(status_code=404, detail=L(lang, "版本不存在", "Version not found"))
    ch.content = v.text or ""
    db.commit()
    return {"ok": True, "id": v.id}


# ---------------- 灵感便签 / 设定集 ----------------


def _ideas_view(db: Session, project_id: str):
    return [
        {"id": i.id, "x": i.x or 0, "y": i.y or 0, "text": i.text or ""}
        for i in db.query(CanvasIdea)
        .filter(CanvasIdea.project_id == project_id)
        .order_by(CanvasIdea.id)
        .all()
    ]


def _bible_view(db: Session, project_id: str):
    return [
        {"id": b.id, "kind": b.kind or "", "name": b.name or "", "note": b.note or ""}
        for b in db.query(BibleEntry)
        .filter(BibleEntry.project_id == project_id)
        .order_by(BibleEntry.id)
        .all()
    ]


@router.get("/{project_id}/ideas")
async def list_ideas(request: Request, project_id: str, db: Session = Depends(get_db)):
    """画布灵感便签列表。"""
    lang = _lang(request)
    project = _novel_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    return {"ideas": _ideas_view(db, project.id)}


@router.post("/{project_id}/ideas")
async def create_idea(request: Request, project_id: str, db: Session = Depends(get_db)):
    """新建灵感便签（body: {text, x, y}）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _novel_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    text = str(body.get("text") or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail=L(lang, "便签内容不能为空", "Idea text required"))
    idea = CanvasIdea(
        project_id=project.id, x=float(body.get("x") or 0), y=float(body.get("y") or 0), text=text
    )
    db.add(idea)
    db.commit()
    return {"ok": True, "id": idea.id, "x": idea.x, "y": idea.y, "text": idea.text}


@router.post("/{project_id}/ideas/{idea_id}")
async def idea_update(request: Request, project_id: str, idea_id: int, db: Session = Depends(get_db)):
    """修改灵感便签内容（body: {text}）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _novel_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    idea = db.get(CanvasIdea, idea_id)
    if idea is None or idea.project_id != project.id:
        raise HTTPException(status_code=404, detail=L(lang, "便签不存在", "Idea not found"))
    text = str(body.get("text") or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail=L(lang, "灵感内容不能为空", "Idea text required"))
    idea.text = text
    db.commit()
    return {"ok": True, "id": idea.id, "text": idea.text}


@router.post("/{project_id}/ideas/{idea_id}/position")
async def idea_position(request: Request, project_id: str, idea_id: int, db: Session = Depends(get_db)):
    """拖动便签改位置（body: {x, y}）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _novel_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    idea = db.get(CanvasIdea, idea_id)
    if idea is None or idea.project_id != project.id:
        raise HTTPException(status_code=404, detail=L(lang, "便签不存在", "Idea not found"))
    idea.x = float(body.get("x") or 0)
    idea.y = float(body.get("y") or 0)
    db.commit()
    return {"ok": True, "id": idea.id, "x": idea.x, "y": idea.y}


@router.delete("/{project_id}/ideas/{idea_id}")
async def delete_idea(request: Request, project_id: str, idea_id: int, db: Session = Depends(get_db)):
    """删除灵感便签。"""
    lang = _lang(request)
    project = _novel_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    idea = db.get(CanvasIdea, idea_id)
    if idea is None or idea.project_id != project.id:
        raise HTTPException(status_code=404, detail=L(lang, "便签不存在", "Idea not found"))
    db.delete(idea)
    db.commit()
    return {"ok": True}


@router.get("/{project_id}/bible")
async def list_bible(request: Request, project_id: str, db: Session = Depends(get_db)):
    """设定集列表（人物 / 世界 / 物件）。"""
    lang = _lang(request)
    project = _novel_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    return {"bible": _bible_view(db, project.id)}


@router.post("/{project_id}/bible")
async def create_bible(request: Request, project_id: str, db: Session = Depends(get_db)):
    """新建设定条目（body: {kind, name, note}）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _novel_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    name = str(body.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail=L(lang, "条目名称不能为空", "Bible name required"))
    entry = BibleEntry(
        project_id=project.id, kind=str(body.get("kind") or ""), name=name, note=str(body.get("note") or "")
    )
    db.add(entry)
    db.commit()
    return {"ok": True, "id": entry.id, "kind": entry.kind, "name": entry.name, "note": entry.note}


@router.post("/{project_id}/bible/{entry_id}")
async def update_bible(request: Request, project_id: str, entry_id: int, db: Session = Depends(get_db)):
    """修改设定条目（body: {kind?, name?, note?}）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _novel_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    entry = db.get(BibleEntry, entry_id)
    if entry is None or entry.project_id != project.id:
        raise HTTPException(status_code=404, detail=L(lang, "条目不存在", "Bible entry not found"))
    if "kind" in body:
        entry.kind = str(body.get("kind") or "")
    if "name" in body:
        entry.name = str(body.get("name") or "")
    if "note" in body:
        entry.note = str(body.get("note") or "")
    db.commit()
    return {"ok": True, "id": entry.id, "kind": entry.kind, "name": entry.name, "note": entry.note}


@router.delete("/{project_id}/bible/{entry_id}")
async def delete_bible(request: Request, project_id: str, entry_id: int, db: Session = Depends(get_db)):
    """删除设定条目。"""
    lang = _lang(request)
    project = _novel_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    entry = db.get(BibleEntry, entry_id)
    if entry is None or entry.project_id != project.id:
        raise HTTPException(status_code=404, detail=L(lang, "条目不存在", "Bible entry not found"))
    db.delete(entry)
    db.commit()
    return {"ok": True}


@router.post("/{project_id}/action")
async def project_action(request: Request, project_id: str, db: Session = Depends(get_db)):
    """同步步骤：season_arc（生成本季大纲）/ chapters（分章规划）。

    正文生成（generate）是长任务，走 POST /tasks（后台 + SSE）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _novel_project(db, project_id, lang)
    sid = str(body.get("season_id") or "")
    season = novel._get_season(db, project, sid) if sid else None
    if season is None:
        raise HTTPException(
            status_code=400, detail=L(lang, "请指定有效的季 (season_id)", "Please provide a valid season_id")
        )
    step = str(body.get("step") or "")
    try:
        if step == "season_arc":
            await novel.step_season_arc(
                db, project, season, lang, extra_prompt=str(body.get("extra_prompt") or "")
            )
        elif step == "chapters":
            await novel.step_chapters(
                db,
                project,
                season,
                lang,
                count_min=int(body.get("count_min") or 0),
                count_max=int(body.get("count_max") or 0),
            )
        else:
            raise HTTPException(status_code=400, detail=L(lang, f"未知步骤：{step}", f"Unknown step: {step}"))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=L(lang, f"{step} 失败：{e}", f"{step} failed: {e}"))
    return {"ok": True}


# ---------------- 后台任务（正文生成） ----------------


@router.post("/{project_id}/tasks")
async def project_tasks(request: Request, project_id: str, db: Session = Depends(get_db)):
    """提交后台任务（批量生成正文），立即返回 {job_id}。

    body：`{ step: 'generate', season_id, indices? }`（indices 省略 = 只生成尚无正文的章）。
    任务由 `services/task_manager` 脱离请求运行：切页 / 刷新 / 断线都不会取消；
    客户端先订阅 `/api/events` 再提交，进度事件实时推送。"""
    lang = _lang(request)
    body = await _json_body(request)
    step = str(body.get("step") or "generate")
    if step != "generate":
        raise HTTPException(
            status_code=400,
            detail=L(lang, f"该步骤不支持后台任务：{step}", f"Task not supported for step: {step}"),
        )
    project = _novel_project(db, project_id, lang)
    sid = str(body.get("season_id") or "")
    season = novel._get_season(db, project, sid) if sid else None
    if season is None:
        raise HTTPException(
            status_code=400, detail=L(lang, "请指定有效的季 (season_id)", "Please provide a valid season_id")
        )
    job = ProjectJob(
        id=uuid.uuid4().hex[:12],
        project_id=project.id,
        kind=step,
        status="running",
        created_at=_now(),
        updated_at=_now(),
    )
    db.add(job)
    db.commit()
    jobs.register(job.id)
    task_manager.spawn(job.id, _run_novel_action(job.id, project.id, season.id, body, lang))
    return {"job_id": job.id, "kind": step}


def _make_job_updater(db: Session, job: ProjectJob, project: Project):
    """任务状态更新器：写库 + 广播快照（任务中心实时刷新）。"""

    def _job(status=None, note=None, error=None, finished=False):
        try:
            if status:
                job.status = status
            if note is not None:
                job.note = str(note)[:500]
            if error is not None:
                job.error = str(error)[:2000]
            job.updated_at = _now()
            if finished:
                job.finished_at = _now()
            db.commit()
        except Exception:
            try:
                db.rollback()
            except Exception:
                pass
        task_manager.publish_job(project_job_snapshot(job, project))

    return _job


async def _run_novel_action(job_id: str, project_id: str, season_id: str, body: dict, lang: str) -> None:
    """后台执行正文生成，事件经 task_manager 广播。

    任务持有独立数据库会话（请求结束不关闭它），结束时统一落库 done/error/cancelled。"""
    db = SessionLocal()
    control = jobs.get(job_id)
    job = db.get(ProjectJob, job_id)
    project = db.get(Project, project_id)
    season = db.get(Season, season_id)
    if job is None or control is None or project is None or season is None:
        if job is not None:
            job.status = "error"
            job.error = "任务上下文已失效"
            job.updated_at = _now()
            job.finished_at = _now()
            try:
                db.commit()
            except Exception:
                db.rollback()
            task_manager.publish_job(project_job_snapshot(job, project))
        jobs.pop(job_id)
        db.close()
        return

    _job = _make_job_updater(db, job, project)

    def progress_cb(current: int, total: int):
        _job(note=f"{current}/{total}")
        task_manager.publish(job_id, E.PROGRESS, {"current": current, "total": total, "title": ""})

    def chapter_cb(ch):
        # 单章正文完成 → 回传正文/状态，前端逐个刷新
        task_manager.publish(
            job_id,
            E.CHAPTER,
            {
                "index": ch.index,
                "title": ch.title or "",
                "summary": ch.summary or "",
                "content": ch.content or "",
                "status": ch.status,
                "error": ch.error or "",
            },
        )

    try:
        raw = body.get("indices")
        indices = [int(x) for x in raw] if raw else None  # 省略/空 = 只生成尚无正文的章
        await novel.step_generate(
            db,
            project,
            season,
            lang=lang,
            indices=indices,
            progress_cb=progress_cb,
            chapter_cb=chapter_cb,
            cancel_event=control.event,
        )
        if control.cancelled:
            _job(status="cancelled", note="已取消", finished=True)
            task_manager.publish(job_id, E.DONE, {"status": "", "cancelled": True})
        else:
            fresh = db.get(Project, project_id)
            _job(status="done", note="完成", finished=True)
            task_manager.publish(job_id, E.DONE, {"status": fresh.status if fresh else ""})
    except JobCancelled:
        _job(status="cancelled", note="已取消", finished=True)
        task_manager.publish(job_id, E.DONE, {"status": "", "cancelled": True})
    except Exception as e:
        _job(status="error", error=str(e), finished=True)
        task_manager.publish(
            job_id,
            E.ERROR,
            {"message": L(lang, f"生成正文失败：{e}", f"Chapter text generation failed: {e}")},
        )
    finally:
        jobs.pop(job_id)
        db.close()


# ---------------- 导出 ----------------


@router.get("/{project_id}/text/export")
def text_export(request: Request, project_id: str, db: Session = Depends(get_db)):
    """导出全书 TXT（各季 + 各章正文合并为一个文本文件）。"""
    lang = _lang(request)
    project = _novel_project(db, project_id, lang)
    text = novel.export_text(db, project)
    path, fname = export_text(project.title or project.origin, project.origin, text)
    return FileResponse(path, filename=fname, media_type="text/plain; charset=utf-8")
