"""短剧项目 API 路由（/api/dramas/*）：仅短剧走向。

- 只调用短剧流水线（pipeline.drama），无 kind 分支
- 与另一类型完全独立：services/api_comic.py
- 设计约定：漫画 / 短剧刻意分成两条重复的独立线（便于分开开发维护），请勿合并 / 勿抽共享基座（见 AGENTS.md）"""

import json as _json
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import func
from sqlalchemy.orm import Session

from config_store import ConfigStore
from db import SessionLocal, get_db
from i18n import L
from models import BibleEntry, CanvasIdea, Chapter, ChapterVersion, Project, ProjectJob, Season
from services import events as E
from services import jobs, task_manager
from services.api_common import (
    MAX_IMAGE_UPLOAD,
    MEDIA_DIR,
    _chapter_view,
    _clamp_page,
    _config_lists,
    _dt_limit_field,
    _dt_loras_field,
    _dt_ref_field,
    _dt_steps_field,
    _json_body,
    _lang,
    _media_url,
    _overlay_opts,
    _project_view,
)
from services.api_tasks import project_job_snapshot
from services.doc_text import ALLOWED_EXTS, MAX_DOC_BYTES, imports_dir
from services.drawthings import MAX_SIDE_LIMIT, MAX_VIDEO_SECONDS
from services.jobs import JobCancelled
from services.pipeline import _now, chars_from_raw
from services.runtime import pipeline

router = APIRouter(prefix="/api/dramas", tags=["drama"])


def _drama_project(db: Session, project_id: str, lang: str) -> Project:
    """取短剧项目：不存在或类型不符（跨命名空间访问）→ 404。"""
    project = pipeline.drama.get(db, project_id)
    if project is None or (project.kind or "") != "drama":
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    return project


def _get_season_any(db: Session, project: Project, season_id: str, lang: str) -> Season | None:
    """按 id 取**本项目**的季（漫画/短剧共用：两者都用同一张 seasons 表与 Season 模型）。

    必须校验 season.project_id == project.id：否则
    POST /api/dramas/{项目A}/seasons/{项目B的季}/characters/... 会写进并改坏项目 B。"""
    s = db.get(Season, season_id) if season_id else None
    return s if (s is not None and s.project_id == project.id) else None


@router.post("")
async def drama_create(request: Request, db: Session = Depends(get_db)):
    """新建短剧创作（简化）：仅需 **模型（LLM 配置）** 与 **项目名称**。
    名称同时作为初始标题与创作主题（seed）；正式标题由「生成大纲」一并产出；
    DrawThings 配置取全局默认（未设则留空，可在项目「设置」中补选）。"""
    lang = _lang(request)
    body = await _json_body(request)
    name = str(body.get("name") or "").strip()
    if not name:
        raise HTTPException(
            status_code=400, detail=L(lang, "项目名称不能为空", "Project name cannot be empty")
        )
    cs = ConfigStore(db)
    llm_cfg = cs.get_llm(str(body.get("llm_config_id") or ""))
    if not llm_cfg:
        raise HTTPException(
            status_code=400,
            detail=L(lang, "请选择有效的模型配置", "Please select a valid model (LLM) config"),
        )
    # DrawThings 配置：显式指定 > 全局默认 > 首个可用配置（新建表单不再手选，项目可在「设置」中更换）
    dt_id = str(body.get("drawthings_config_id") or "").strip()
    if not dt_id:
        dt_id = str(cs.get_settings().get("default_dt_config_id") or "").strip()
    dt_cfg = cs.get_drawthing(dt_id) if dt_id else None
    if dt_cfg is None:
        dt_items = cs.list_drawthing()
        if dt_items:
            dt_cfg = dt_items[0]
    if dt_cfg is None:
        raise HTTPException(
            status_code=400,
            detail=L(
                lang,
                "请先在「配置管理」创建 DrawThings 配置，并在系统设置中设为默认",
                "Create a DrawThings config in Config Management first (optionally set it as the default)",
            ),
        )
    project = pipeline.drama.create(db, "drama", name, llm_cfg.id, dt_cfg.id if dt_cfg else "", title=name)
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
    """创作列表：类型/状态/关键词筛选 + 排序（创建时间 / 最近活跃）+ 分页。"""
    page, size = _clamp_page(page, size)
    rows, total = pipeline.drama.list_projects(
        db, "drama", status or None, q.strip(), sort, size, (page - 1) * size
    )
    # 只统计当前页项目的片段数：此前按全表 GROUP BY，项目越多越慢（每页仅 10 条却扫全库）。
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
    """重命名创作（修改标题）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if not project:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    title = str(body.get("title") or "").strip()
    if not title:
        raise HTTPException(status_code=400, detail=L(lang, "标题不能为空", "Title cannot be empty"))
    project.title = title[:200]
    project.updated_at = _now()
    db.commit()
    return {"ok": True, "title": title}


@router.post("/{project_id}/delete")
def project_delete(request: Request, project_id: str, db: Session = Depends(get_db)):
    """删除创作（含全部章节与媒体文件）。"""
    lang = _lang(request)
    project = _drama_project(db, project_id, lang)
    if not project:
        raise HTTPException(status_code=404, detail=L(_lang(request), "项目不存在", "Project not found"))
    pipeline.drama.delete_project(db, project)
    return {"ok": True}


@router.get("/{project_id}")
def project_view(request: Request, project_id: str, db: Session = Depends(get_db)):
    """项目详情：状态/篇幅/首图 + 各季（大纲/角色）+ 章节 + 可选配置。"""
    lang = _lang(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    pipeline.drama.ensure_first_episode(
        db, project
    )  # 保证存在第一季（旧项目懒迁移：自动建第一季并入孤儿章节）
    unknown = L(lang, "未知配置", "Unknown config")
    cs = ConfigStore(db)
    llm_cfg = cs.get_llm(project.llm_config_id)
    dt_cfg = cs.get_drawthing(project.drawthings_config_id)
    chapters = db.query(Chapter).filter(Chapter.project_id == project.id).order_by(Chapter.index).all()
    data = {
        "project": {
            "id": project.id,
            "kind": project.kind,
            "title": project.title or "",
            "origin": project.origin,
            "status": project.status,
            "global_prompt": project.global_prompt or "",
            "characters": [
                {
                    "id": c["id"],
                    "name": c["name"],
                    "description": c["description"],
                    "image_url": _media_url(c["image"]),
                }
                for c in chars_from_raw(project.characters)
            ],
            "res_width": project.res_width or 0,
            "res_height": project.res_height or 0,
            "auto_score": project.auto_score or 0,
            "score_min": project.score_min or 60,
            "auto_redo": project.auto_redo or 0,
            "stop_on_low": project.stop_on_low or 0,
            "first_image_url": _media_url(project.first_image or ""),
            "created_at": project.created_at,
            "updated_at": project.updated_at,
            "llm_config_id": project.llm_config_id,
            "drawthings_config_id": project.drawthings_config_id,
            "dt_loras_image": project.dt_loras_image,
            "dt_loras_video": project.dt_loras_video,
            "dt_model_image": project.dt_model_image or "",
            "dt_max_steps_image": project.dt_max_steps_image or 0,
            "dt_max_steps_video": project.dt_max_steps_video or 0,
            "dt_max_side": project.dt_max_side or 0,
            "dt_max_seconds": project.dt_max_seconds or 0,
            "dt_model_video": project.dt_model_video or "",
            "dt_ref_image": project.dt_ref_image or "",
            "dt_ref_video": project.dt_ref_video or "",
            "llm_name": llm_cfg.name if llm_cfg else unknown,
            "llm_vision": bool(
                llm_cfg and str(getattr(llm_cfg, "supports_vision", "") or "").lower() == "yes"
            ),
            "dt_name": dt_cfg.name if dt_cfg else unknown,
        },
        "seasons": [
            {
                "id": s.id,
                "number": s.number,
                "title": s.title or "",
                "arc": s.arc or "",
                "first_image_url": _media_url(s.first_image or ""),
                "cover_as_first_ref": bool(s.cover_as_first_ref),
                "characters": [
                    {
                        "id": c["id"],
                        "name": c["name"],
                        "description": c["description"],
                        "image_url": _media_url(c["image"]),
                    }
                    for c in chars_from_raw(s.characters)
                ],
                "count_min": s.count_min or 0,
                "count_max": s.count_max or 0,
            }
            for s in (db.query(Season).filter(Season.project_id == project.id).order_by(Season.number).all())
        ],
        "chapters": [_chapter_view(c) for c in chapters],
        "ideas": _ideas_view(db, project.id),
        "bible": _bible_view(db, project.id),
    }
    data.update(_config_lists(db, project))
    return data


@router.post("/{project_id}/config")
async def project_config_update(request: Request, project_id: str, db: Session = Depends(get_db)):
    """随时调整项目设置：所用 LLM / DrawThings 配置 + 自动评分开关（下一步起生效）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    cs = ConfigStore(db)
    llm_cfg = cs.get_llm(str(body.get("llm_config_id") or ""))
    dt_cfg = cs.get_drawthing(str(body.get("drawthings_config_id") or ""))
    if not llm_cfg or not dt_cfg:
        raise HTTPException(
            status_code=400,
            detail=L(
                lang, "请选择有效的 LLM 与 DrawThings 配置", "Please select valid LLM and DrawThings configs"
            ),
        )
    project.llm_config_id = llm_cfg.id
    project.drawthings_config_id = dt_cfg.id
    # 功能级模型 / 参考图开关（模型留空 = 跟随配置，未传 = 不改）
    if "dt_model_image" in body:
        project.dt_model_image = str(body.get("dt_model_image") or "").strip()[:200]
    if "dt_model_video" in body:
        project.dt_model_video = str(body.get("dt_model_video") or "").strip()[:200]
    for key in ("dt_loras_image", "dt_loras_video"):
        if key in body:
            setattr(project, key, _dt_loras_field(body, key))
    project.dt_ref_image = _dt_ref_field(body, "dt_ref_image")
    project.dt_ref_video = _dt_ref_field(body, "dt_ref_video")
    # 最大 Step 数（图像 / 视频分开，随所选模型一起配；未传 = 不改）
    if "dt_max_steps_image" in body:
        project.dt_max_steps_image = _dt_steps_field(body, "dt_max_steps_image", lang)
    if "dt_max_steps_video" in body:
        project.dt_max_steps_video = _dt_steps_field(body, "dt_max_steps_video", lang)
    if "dt_max_side" in body:
        project.dt_max_side = _dt_limit_field(body, "dt_max_side", MAX_SIDE_LIMIT, lang)
    if "dt_max_seconds" in body:
        project.dt_max_seconds = _dt_limit_field(body, "dt_max_seconds", MAX_VIDEO_SECONDS, lang)
    # 自动评分（设置弹框内调整；未传 = 不改）
    for key in ("auto_score", "auto_redo", "stop_on_low"):
        if key in body:
            setattr(project, key, 1 if body.get(key) else 0)
    if "score_min" in body:
        try:
            project.score_min = max(0, min(100, int(body.get("score_min") or 0)))
        except (TypeError, ValueError):
            raise HTTPException(
                status_code=400,
                detail=L(lang, "评分阈值必须是数字（0–100）", "Score threshold must be a number (0-100)"),
            )
    project.updated_at = _now()
    db.commit()
    return {"ok": True}


# ---------------- 季（篇章）CRUD ----------------
@router.post("/{project_id}/seasons")
async def project_season_create(request: Request, project_id: str, db: Session = Depends(get_db)):
    """新增一季（body: {title}）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    season = pipeline.drama.add_episode(db, project, title=str(body.get("title") or ""))
    return {"id": season.id, "number": season.number, "title": season.title or ""}


@router.patch("/{project_id}/seasons/{season_id}")
async def project_season_update(
    request: Request, project_id: str, season_id: str, db: Session = Depends(get_db)
):
    """保存季（篇章）级编辑：季名 / 季大纲 / 季角色 / 章节数量设定 / 每章(标题+摘要)。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    season = pipeline.drama._get_episode(db, project, season_id)
    if season is None:
        raise HTTPException(status_code=404, detail=L(lang, "集不存在", "Episode not found"))
    raw = body.get("chapters")
    chapters = None
    if isinstance(raw, list):
        chapters = [
            {"title": str(c.get("title") or ""), "summary": str(c.get("summary") or "")}
            for c in raw
            if isinstance(c, dict)
        ]
    raw_chars = body.get("characters")
    characters = None
    if isinstance(raw_chars, list):
        characters = [
            {
                "id": str(c.get("id") or ""),
                "name": str(c.get("name") or ""),
                "description": str(c.get("description") or ""),
            }
            for c in raw_chars
            if isinstance(c, dict)
        ]
    try:
        pipeline.drama.save_episode(
            db,
            project,
            season,
            title=body.get("title"),
            arc=body.get("arc"),
            characters=characters,
            count_min=body.get("count_min"),
            count_max=body.get("count_max"),
            chapters=chapters,
        )
    except Exception as e:
        raise HTTPException(status_code=400, detail=L(lang, f"保存季失败：{e}", f"Save season failed: {e}"))
    return {"ok": True}


@router.delete("/{project_id}/seasons/{season_id}")
def project_season_delete(request: Request, project_id: str, season_id: str, db: Session = Depends(get_db)):
    """删除一季（连同其章节/媒体/季角色参考图），剩余季重排。"""
    lang = _lang(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    try:
        pipeline.drama.delete_episode(db, project, season_id)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    return {"ok": True}


@router.post("/{project_id}/action")
async def project_action(request: Request, project_id: str, db: Session = Depends(get_db)):
    """推进流水线：season_arc（本集大纲，同时产出作品标题）/ season_chars（本集角色）/ chars（角色设定）/ chapters（拆章）/ generate（生成未完成章节）。
    除 chars 外均需 body 传 season_id。"""
    lang = _lang(request)
    body = await _json_body(request)
    step = str(body.get("step") or "")
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    season = None
    if step in ("chapters", "generate", "season_arc", "episode_arc", "season_chars", "episode_chars"):
        sid = str(body.get("season_id") or "")
        season = pipeline.drama._get_episode(db, project, sid) if sid else None
        if season is None:
            raise HTTPException(
                status_code=400,
                detail=L(lang, "请指定有效的季 (season_id)", "Please provide a valid season_id"),
            )
    try:
        if step == "global_chars":
            project = await pipeline.drama.step_project_chars(
                db, project, lang, extra_prompt=str(body.get("extra_prompt") or "")
            )
        elif step in ("season_arc", "episode_arc"):
            project = await pipeline.drama.step_episode_arc(
                db, project, season, lang, extra_prompt=str(body.get("extra_prompt") or "")
            )
        elif step in ("season_chars", "episode_chars"):
            project = await pipeline.drama.step_episode_chars(
                db, project, season, lang, extra_prompt=str(body.get("extra_prompt") or "")
            )
        elif step == "chapters":
            project = await pipeline.drama.step_clips(
                db,
                project,
                season,
                lang,
                count_min=int(body.get("count_min") or 0),
                count_max=int(body.get("count_max") or 0),
            )
        elif step == "generate":
            project = await pipeline.drama.step_generate(db, project, season, lang=lang)
        else:
            raise HTTPException(status_code=400, detail=L(lang, f"未知步骤: {step}", f"Unknown step: {step}"))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=L(lang, f"【{step}】失败：{e}", f"[{step}] failed: {e}"))
    return {"ok": True}


@router.post("/{project_id}/tasks")
async def project_tasks(request: Request, project_id: str, db: Session = Depends(get_db)):
    """提交后台任务（逐章生成 / 逐片段规划 / 批量评分），立即返回 {job_id}。

    body：`{ step: 'generate' | 'chapters' | 'score', season_id, indices?, count_min?, count_max?, mode? }`
    任务由 `services/task_manager` 脱离请求运行：切页 / 刷新 / 断线都不会取消；
    客户端先订阅 `/api/events` 再提交，进度事件实时推送。
    """
    lang = _lang(request)
    body = await _json_body(request)
    step = str(body.get("step") or "generate")
    if step not in ("generate", "chapters", "score"):
        raise HTTPException(
            status_code=400,
            detail=L(lang, f"该步骤不支持后台任务：{step}", f"Task not supported for step: {step}"),
        )
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    sid = str(body.get("season_id") or "")
    season = pipeline.drama._get_episode(db, project, sid) if sid else None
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
    task_manager.spawn(job.id, _run_project_action(job.id, project.id, season.id, step, body, lang))
    return {"job_id": job.id, "kind": step}


def _finish_project_job(db: Session, job: ProjectJob, status: str, error: str = "") -> None:
    job.status = status
    if error:
        job.error = error[:2000]
    job.updated_at = _now()
    job.finished_at = _now()
    try:
        db.commit()
    except Exception:
        try:
            db.rollback()
        except Exception:
            pass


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


async def _run_project_action(
    job_id: str, project_id: str, season_id: str, step: str, body: dict, lang: str
) -> None:
    """后台执行逐章推进（生成画面 / 片段规划 / 批量评分），事件经 task_manager 广播。

    任务持有独立数据库会话（请求结束不关闭它），结束时统一落库 done/error/cancelled。
    """
    db = SessionLocal()
    control = jobs.get(job_id)
    job = db.get(ProjectJob, job_id)
    project = db.get(Project, project_id)
    season = db.get(Season, season_id)
    if job is None or control is None or project is None or season is None:
        if job is not None:
            _finish_project_job(db, job, "error", "任务上下文已失效")
            task_manager.publish_job(project_job_snapshot(job, project))
        jobs.pop(job_id)
        db.close()
        return

    cancel_event = control.event
    _job = _make_job_updater(db, job, project)

    async def progress_cb(current: int, total: int, title: str):
        _job(note=f"{current}/{total} {title or ''}".strip())
        task_manager.publish(job_id, E.PROGRESS, {"current": current, "total": total, "title": title or ""})

    async def chapter_cb(ch):
        # 生成画面：单章两步完成 → 回传提示词/描述/分辨率/媒体/状态，前端逐个刷新（后续章节仍参考它）
        task_manager.publish(
            job_id,
            E.CHAPTER,
            {
                "index": ch.index,
                "description": ch.description or "",
                "prompt": ch.prompt or "",
                "negative_prompt": getattr(ch, "negative_prompt", "") or "",
                "width": ch.width or 0,
                "height": ch.height or 0,
                "media_url": _media_url(ch.media_path or ""),
                "status": ch.status,
                "error": ch.error or "",
                "score": ch.score or 0,
                "score_note": ch.score_note or "",
            },
        )

    async def score_cb(ch, score, note, rd):
        # 自动评分事件：score 为 None 时 note 携带阶段（scoring/redo）；为数字时是评分结果
        note = note or ""
        phase = str(note) if score is None else "result"
        if note == "stopped":
            phase = "stopped"  # 低于阈值停止生成（score 仍为该章分数）
        task_manager.publish(
            job_id,
            E.SCORE,
            {
                "index": ch.index,
                "title": ch.title or "",
                "score": score,
                "note": "" if (score is None or note == "stopped") else note,
                "phase": phase,
                "redo": rd,
            },
        )

    async def plan_cb(ch):
        # 片段规划：单章规划完成 → 回传标题/摘要/状态，前端逐个补入
        task_manager.publish(
            job_id,
            E.CHAPTER,
            {"index": ch.index, "title": ch.title or "", "summary": ch.summary or "", "status": ch.status},
        )

    try:
        if step == "chapters":
            raw = body.get("indices")
            indices = [int(x) for x in raw] if raw else None  # 省略/空 = 全季重规划
            await pipeline.drama.step_chapters_stream(
                db,
                project,
                season,
                lang=lang,
                count_min=int(body.get("count_min") or 0),
                count_max=int(body.get("count_max") or 0),
                indices=indices,
                mode=str(body.get("mode") or "replan"),  # replan=重做 / append=新增
                progress_cb=progress_cb,
                chapter_done_cb=plan_cb,
                cancel_event=cancel_event,
            )
        elif step == "score":
            # LLM 批量评分：逐章评分（季内），单章失败不阻塞后续章节（error 阶段事件单独提示）
            raw = body.get("indices")
            indices = [int(x) for x in raw] if raw else None  # 省略/空 = 全季
            chapters = pipeline.drama._episode_clips(db, project, season)
            targets = (
                list(enumerate(chapters))
                if indices is None
                else [(i, chapters[i]) for i in indices if 0 <= i < len(chapters)]
            )
            for pos, (i, ch) in enumerate(targets, start=1):
                control.check()  # 取消则抛 JobCancelled
                await progress_cb(pos, len(targets), ch.title)
                await score_cb(ch, None, "scoring", 0)
                try:
                    score, note = await pipeline.drama.llm_score_clip(db, project, season, i, lang)
                except ValueError as e:
                    task_manager.publish(
                        job_id,
                        E.SCORE,
                        {
                            "index": ch.index,
                            "title": ch.title or "",
                            "score": None,
                            "note": str(e),
                            "phase": "error",
                            "redo": 0,
                        },
                    )
                    continue
                await score_cb(ch, score, note, 0)
                await chapter_cb(ch)
        else:
            raw = body.get("indices")
            indices = [int(x) for x in raw] if raw else None  # 省略/空 = 全部
            await pipeline.drama.step_generate(
                db,
                project,
                season,
                indices=indices,
                lang=lang,
                progress_cb=progress_cb,
                chapter_done_cb=chapter_cb,
                score_cb=score_cb,
                cancel_event=cancel_event,
            )
        fresh = db.get(Project, project_id)
        if control.cancelled:
            _job(status="cancelled", note="已取消", finished=True)
            task_manager.publish(job_id, E.DONE, {"status": "", "cancelled": True})
        else:
            _job(status="done", note="完成", finished=True)
            task_manager.publish(job_id, E.DONE, {"status": fresh.status if fresh else ""})
    except JobCancelled:
        _job(status="cancelled", note="已取消", finished=True)
        task_manager.publish(job_id, E.DONE, {"status": "", "cancelled": True})
    except Exception as e:
        if step == "chapters":
            msg, msg_en = "规划片段失败：", "Planning clips failed: "
        elif step == "score":
            msg, msg_en = "批量评分失败：", "Batch scoring failed: "
        else:
            msg, msg_en = "生成画面失败：", "Generation failed: "
        _job(status="error", error=str(e), finished=True)
        task_manager.publish(job_id, E.ERROR, {"message": L(lang, msg + str(e), msg_en + str(e))})
    finally:
        jobs.pop(job_id)
        db.close()


@router.get("/{project_id}/jobs")
def project_jobs(
    request: Request, project_id: str, active: int = 0, limit: int = 20, db: Session = Depends(get_db)
):
    """项目任务列表（Job）：可按 active=1 只看运行中；用于可观测与「停止生成」。"""
    lang = _lang(request)
    project = _drama_project(db, project_id, lang)
    jobs.reap_stale(db, ProjectJob)  # 顺带收割幽灵 running（进程重启后的残留）
    q = db.query(ProjectJob).filter(ProjectJob.project_id == project.id)
    if active:
        q = q.filter(ProjectJob.status == "running")
    rows = q.order_by(ProjectJob.created_at.desc()).limit(min(max(limit, 1), 100)).all()
    return {
        "jobs": [
            {
                "id": j.id,
                "kind": j.kind,
                "status": j.status,
                "note": j.note or "",
                "error": j.error or "",
                "created_at": j.created_at or "",
                "updated_at": j.updated_at or "",
                "finished_at": j.finished_at or "",
            }
            for j in rows
        ],
        "total": len(rows),
    }


@router.post("/{project_id}/jobs/{job_id}/cancel")
def project_job_cancel(request: Request, project_id: str, job_id: str, db: Session = Depends(get_db)):
    """取消运行中的生成任务：置位取消句柄（协作式停止，不依赖客户端连接）。"""
    lang = _lang(request)
    project = _drama_project(db, project_id, lang)
    job = db.get(ProjectJob, job_id)
    if not job or job.project_id != project.id:
        raise HTTPException(status_code=404, detail=L(lang, "任务不存在", "Job not found"))
    if job.status != "running":
        return {"ok": True, "status": job.status}
    if not jobs.cancel(job_id):
        job.status = "cancelled"
        job.updated_at = _now()
        job.finished_at = _now()
        db.commit()
        return {"ok": True, "status": "cancelled"}
    return {"ok": True, "status": "cancelling"}


@router.post("/{project_id}/import-doc")
async def project_import_doc(
    request: Request,
    project_id: str,
    file: UploadFile = File(...),
    season_id: str = Form(""),
    db: Session = Depends(get_db),
):
    """上传文档（txt / md / pdf / docx）→ 后台解析拆章，立即返回 `{job_id}`。

    每解析出一段经 `import_item` 事件推送（预览不落库）；任务结束后预览 JSON 存在 `ProjectJob.result`。
    用户在预览里确认（可编辑标题 / 剔除章节）后再调 `/import-apply` 写入。
    """
    lang = _lang(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    season = pipeline.drama._get_episode(db, project, season_id) if season_id else None
    if season is None:
        raise HTTPException(
            status_code=400, detail=L(lang, "请指定有效的季 (season_id)", "Please provide a valid season_id")
        )
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_EXTS:
        raise HTTPException(
            status_code=400,
            detail=L(
                lang,
                f"不支持的文件类型：{ext or '未知'}（支持 txt / md / pdf / docx）",
                f"Unsupported file type: {ext or 'unknown'} (txt / md / pdf / docx)",
            ),
        )
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail=L(lang, "文件为空", "The file is empty"))
    if len(data) > MAX_DOC_BYTES:
        raise HTTPException(
            status_code=400,
            detail=L(
                lang,
                f"文件超过 {MAX_DOC_BYTES // (1024 * 1024)}MB 上限",
                f"The file exceeds the {MAX_DOC_BYTES // (1024 * 1024)}MB limit",
            ),
        )
    dest = imports_dir() / f"{uuid.uuid4().hex}{ext}"
    dest.write_bytes(data)
    filename = file.filename or dest.name
    job = ProjectJob(
        id=uuid.uuid4().hex[:12],
        project_id=project.id,
        kind="import",
        status="running",
        created_at=_now(),
        updated_at=_now(),
    )
    db.add(job)
    db.commit()
    jobs.register(job.id)
    task_manager.spawn(job.id, _run_import(job.id, project.id, season.id, str(dest), filename, lang))
    return {"job_id": job.id, "filename": filename}


async def _run_import(
    job_id: str, project_id: str, season_id: str, path: str, filename: str, lang: str
) -> None:
    """后台解析文档：逐块调 LLM 拆片段，逐段广播 import_item，结果写入 job.result。"""
    db = SessionLocal()
    control = jobs.get(job_id)
    job = db.get(ProjectJob, job_id)
    project = db.get(Project, project_id)
    season = db.get(Season, season_id)
    if job is None or control is None or project is None or season is None:
        if job is not None:
            _finish_project_job(db, job, "error", "任务上下文已失效")
            task_manager.publish_job(project_job_snapshot(job, project))
        jobs.pop(job_id)
        db.close()
        return
    _job = _make_job_updater(db, job, project)

    async def progress_cb(current: int, total: int, title: str):
        _job(note=f"{current}/{total} {title or ''}".strip())
        task_manager.publish(job_id, E.PROGRESS, {"current": current, "total": total, "title": title or ""})

    async def item_cb(item: dict, index: int):
        task_manager.publish(
            job_id,
            E.IMPORT_ITEM,
            {"index": index, "title": item.get("title", ""), "summary": item.get("summary", "")},
        )

    try:
        data = Path(path).read_bytes()
        items = await pipeline.drama.import_chapters_preview(
            db,
            project,
            season,
            filename,
            data,
            lang=lang,
            progress_cb=progress_cb,
            item_cb=item_cb,
            cancel_event=control.event,
        )
        job.result = _json.dumps({"filename": filename, "chapters": items}, ensure_ascii=False)
        _job(status="done", note=f"{len(items)} 段", finished=True)
        task_manager.publish(job_id, E.DONE, {"count": len(items)})
    except JobCancelled:
        _job(status="cancelled", note="已取消", finished=True)
        task_manager.publish(job_id, E.DONE, {"status": "", "cancelled": True})
    except Exception as e:
        _job(status="error", error=str(e), finished=True)
        task_manager.publish(
            job_id, E.ERROR, {"message": L(lang, f"解析文档失败：{e}", f"Failed to parse the document: {e}")}
        )
    finally:
        jobs.pop(job_id)
        db.close()


@router.post("/{project_id}/import-apply")
async def project_import_apply(request: Request, project_id: str, db: Session = Depends(get_db)):
    """把预览中确认的片段写入所选季末尾：body `{job_id?, season_id, chapters:[{title,summary}]}`。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    season = (
        pipeline.drama._get_episode(db, project, str(body.get("season_id") or ""))
        if body.get("season_id")
        else None
    )
    if season is None:
        raise HTTPException(
            status_code=400, detail=L(lang, "请指定有效的季 (season_id)", "Please provide a valid season_id")
        )
    chapters = body.get("chapters")
    if not isinstance(chapters, list) or not chapters:
        raise HTTPException(status_code=400, detail=L(lang, "没有可导入的片段", "No clips to import"))
    job_id = str(body.get("job_id") or "")
    if job_id:
        job = db.get(ProjectJob, job_id)
        if not job or job.project_id != project.id:
            raise HTTPException(status_code=404, detail=L(lang, "任务不存在", "Task not found"))
    try:
        count = pipeline.drama.apply_imported_chapters(db, project, season, chapters, lang)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=L(lang, str(e), str(e)))
    return {"ok": True, "count": count}


@router.post("/{project_id}/gen/{index}")
async def project_gen_single(request: Request, project_id: str, index: int, db: Session = Depends(get_db)):
    """生成指定章节（季内）—— 提交后台任务，立即返回 {job_id}。body 需 season_id。

    两步连贯（① 重写提示词 ② 生图/生视频）在后台执行，单章事件经 /api/events 推送。
    """
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    sid = str(body.get("season_id") or "")
    season = pipeline.drama._get_episode(db, project, sid) if sid else None
    if season is None:
        raise HTTPException(
            status_code=400, detail=L(lang, "请指定有效的季 (season_id)", "Please provide a valid season_id")
        )
    chapters = pipeline.drama._episode_clips(db, project, season)
    if not (0 <= index < len(chapters)):
        raise HTTPException(status_code=404, detail=L(lang, "片段不存在", "Chapter not found"))
    job = ProjectJob(
        id=uuid.uuid4().hex[:12],
        project_id=project.id,
        kind="single",
        status="running",
        created_at=_now(),
        updated_at=_now(),
    )
    db.add(job)
    db.commit()
    jobs.register(job.id)
    task_manager.spawn(
        job.id,
        _run_single_generate(job.id, project.id, season.id, index, str(body.get("extra_prompt") or ""), lang),
    )
    return {"job_id": job.id, "index": index}


async def _run_single_generate(
    job_id: str, project_id: str, season_id: str, index: int, extra_prompt: str, lang: str
) -> None:
    """后台生成单章：完成后广播 chapter / done（或 error）。"""
    db = SessionLocal()
    control = jobs.get(job_id)
    job = db.get(ProjectJob, job_id)
    project = db.get(Project, project_id)
    season = db.get(Season, season_id)
    if job is None or control is None or project is None or season is None:
        if job is not None:
            _finish_project_job(db, job, "error", "任务上下文已失效")
            task_manager.publish_job(project_job_snapshot(job, project))
        jobs.pop(job_id)
        db.close()
        return
    _job = _make_job_updater(db, job, project)

    async def chapter_cb(ch):
        task_manager.publish(
            job_id,
            E.CHAPTER,
            {
                "index": ch.index,
                "description": ch.description or "",
                "prompt": ch.prompt or "",
                "negative_prompt": getattr(ch, "negative_prompt", "") or "",
                "width": ch.width or 0,
                "height": ch.height or 0,
                "media_url": _media_url(ch.media_path or ""),
                "status": ch.status,
                "error": ch.error or "",
                "score": ch.score or 0,
                "score_note": ch.score_note or "",
            },
        )

    try:
        await pipeline.drama.step_generate(
            db,
            project,
            season,
            indices=[index],
            lang=lang,
            cancel_event=control.event,
            extra_prompt=extra_prompt,
            chapter_done_cb=chapter_cb,
        )
        if control.cancelled:
            _job(status="cancelled", note="已取消", finished=True)
            task_manager.publish(job_id, E.DONE, {"status": "", "cancelled": True})
        else:
            _job(status="done", note="完成", finished=True)
            task_manager.publish(job_id, E.DONE, {"status": ""})
    except JobCancelled:
        _job(status="cancelled", note="已取消", finished=True)
        task_manager.publish(job_id, E.DONE, {"status": "", "cancelled": True})
    except Exception as e:
        _job(status="error", error=str(e), finished=True)
        task_manager.publish(
            job_id,
            E.ERROR,
            {
                "message": L(
                    lang,
                    f"【生成第{index + 1}章】失败：{e}",
                    f"[Generate chapter {index + 1}] failed: {e}",
                )
            },
        )
    finally:
        jobs.pop(job_id)
        db.close()


@router.post("/{project_id}/chapters/{index}/score")
async def project_chapter_score(request: Request, project_id: str, index: int, db: Session = Depends(get_db)):
    """LLM 自动评分：对指定章节（季内）重新评分 —— 提交后台任务，立即返回 {job_id}。

    body 需 season_id（无需分值）。评分不涉及生成，可随时调用；结果经 score 事件推送。
    """
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    sid = str(body.get("season_id") or "")
    season = pipeline.drama._get_episode(db, project, sid) if sid else None
    if season is None:
        raise HTTPException(
            status_code=400, detail=L(lang, "请指定有效的季 (season_id)", "Please provide a valid season_id")
        )
    chapters = pipeline.drama._episode_clips(db, project, season)
    if not (0 <= index < len(chapters)):
        raise HTTPException(status_code=404, detail=L(lang, "片段不存在", "Chapter not found"))
    job = ProjectJob(
        id=uuid.uuid4().hex[:12],
        project_id=project.id,
        kind="score",
        status="running",
        created_at=_now(),
        updated_at=_now(),
    )
    db.add(job)
    db.commit()
    jobs.register(job.id)
    task_manager.spawn(job.id, _run_single_score(job.id, project.id, season.id, index, lang))
    return {"job_id": job.id, "index": index}


async def _run_single_score(job_id: str, project_id: str, season_id: str, index: int, lang: str) -> None:
    """后台单章评分：广播 score（scoring → result/error）与 done。"""
    db = SessionLocal()
    control = jobs.get(job_id)
    job = db.get(ProjectJob, job_id)
    project = db.get(Project, project_id)
    season = db.get(Season, season_id)
    if job is None or control is None or project is None or season is None:
        if job is not None:
            _finish_project_job(db, job, "error", "任务上下文已失效")
            task_manager.publish_job(project_job_snapshot(job, project))
        jobs.pop(job_id)
        db.close()
        return
    _job = _make_job_updater(db, job, project)
    try:
        chapters = pipeline.drama._episode_clips(db, project, season)
        ch = chapters[index]
        task_manager.publish(
            job_id,
            E.SCORE,
            {
                "index": index,
                "title": ch.title or "",
                "score": None,
                "note": "scoring",
                "phase": "scoring",
                "redo": 0,
            },
        )
        score, note = await pipeline.drama.llm_score_clip(db, project, season, index, lang)
        task_manager.publish(
            job_id,
            E.SCORE,
            {
                "index": index,
                "title": ch.title or "",
                "score": score,
                "note": note,
                "phase": "result",
                "redo": 0,
            },
        )
        _job(status="done", note="完成", finished=True)
        task_manager.publish(job_id, E.DONE, {"status": ""})
    except ValueError as e:
        task_manager.publish(
            job_id,
            E.SCORE,
            {
                "index": index,
                "title": "",
                "score": None,
                "note": str(e),
                "phase": "error",
                "redo": 0,
            },
        )
        _job(status="error", error=str(e), finished=True)
        task_manager.publish(job_id, E.ERROR, {"message": L(lang, str(e), str(e))})
    except Exception as e:
        _job(status="error", error=str(e), finished=True)
        task_manager.publish(job_id, E.ERROR, {"message": L(lang, f"评分失败：{e}", f"Scoring failed: {e}")})
    finally:
        jobs.pop(job_id)
        db.close()


@router.post("/{project_id}/edit/{index}")
async def project_edit(request: Request, project_id: str, index: int, db: Session = Depends(get_db)):
    """保存指定章节（季内）的出图提示词。body 需 season_id。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    sid = str(body.get("season_id") or "")
    season = pipeline.drama._get_episode(db, project, sid) if sid else None
    if season is None:
        raise HTTPException(
            status_code=400, detail=L(lang, "请指定有效的季 (season_id)", "Please provide a valid season_id")
        )
    chapters = pipeline.drama._episode_clips(db, project, season)
    if not (0 <= index < len(chapters)):
        raise HTTPException(status_code=404, detail=L(lang, "片段不存在", "Clip not found"))

    def _int_or_none(v):
        try:
            return int(v)
        except (TypeError, ValueError):
            return None

    pipeline.drama.save_clip_fields(
        db,
        project,
        season,
        index,
        str(body.get("prompt") or ""),
        seconds=_int_or_none(body.get("seconds")),
        negative_prompt=str(body.get("negative_prompt") or "") if "negative_prompt" in body else None,
    )
    return {"ok": True}


# ---------------- 章节：增删排序（季内） / 手动完成 ----------------
@router.post("/{project_id}/chapters")
async def project_chapter_add(request: Request, project_id: str, db: Session = Depends(get_db)):
    """在季末尾新增一章。body 需 season_id。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    sid = str(body.get("season_id") or "")
    season = pipeline.drama._get_episode(db, project, sid) if sid else None
    if season is None:
        raise HTTPException(
            status_code=400, detail=L(lang, "请指定有效的季 (season_id)", "Please provide a valid season_id")
        )
    pipeline.drama.add_clip(db, project, season)
    return {"ok": True}


@router.delete("/{project_id}/chapters/{index}")
async def project_chapter_delete(
    request: Request, project_id: str, index: int, db: Session = Depends(get_db)
):
    """删除季内第 index 章（连同清理媒体文件）。body/query 需 season_id。"""
    lang = _lang(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    sid = str(request.query_params.get("season_id") or "")
    if not sid:
        try:
            body = await _json_body(request)
            sid = str(body.get("season_id") or "")
        except Exception:
            pass
    season = pipeline.drama._get_episode(db, project, sid) if sid else None
    if season is None:
        raise HTTPException(
            status_code=400, detail=L(lang, "请指定有效的季 (season_id)", "Please provide a valid season_id")
        )
    chapters = pipeline.drama._episode_clips(db, project, season)
    if not (0 <= index < len(chapters)):
        raise HTTPException(status_code=404, detail=L(lang, "片段不存在", "Clip not found"))
    pipeline.drama.delete_clip(db, project, season, index)
    return {"ok": True}


@router.post("/{project_id}/chapters/delete-batch")
async def project_chapters_delete_batch(request: Request, project_id: str, db: Session = Depends(get_db)):
    """批量删除季内片段（连同清理媒体文件），其余片段重新编号。body 需 season_id；
    indices 可选（季内序号列表，缺省=删除该季全部片段）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    sid = str(body.get("season_id") or "")
    season = pipeline.drama._get_episode(db, project, sid) if sid else None
    if season is None:
        raise HTTPException(
            status_code=400, detail=L(lang, "请指定有效的季 (season_id)", "Please provide a valid season_id")
        )
    raw = body.get("indices")
    indices = None if raw is None else [int(i) for i in raw]
    pipeline.drama.delete_clips(db, project, season, indices)
    return {"ok": True}


@router.post("/{project_id}/chapters/clear")
async def project_chapters_clear(request: Request, project_id: str, db: Session = Depends(get_db)):
    """批量清空季内章节产物（产物/出图提示词/评分）。body 需 season_id；
    indices 可选（季内序号列表，缺省=该季全部章节）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    sid = str(body.get("season_id") or "")
    season = pipeline.drama._get_episode(db, project, sid) if sid else None
    if season is None:
        raise HTTPException(
            status_code=400, detail=L(lang, "请指定有效的季 (season_id)", "Please provide a valid season_id")
        )
    raw = body.get("indices")
    indices = None if raw is None else [int(i) for i in raw]
    pipeline.drama.clear_clips(db, project, season, indices)
    return {"ok": True}


@router.post("/{project_id}/chapters/{index}/clear")
async def project_chapter_clear(request: Request, project_id: str, index: int, db: Session = Depends(get_db)):
    """清空季内第 index 章的产物（产物/出图提示词/评分）。body 需 season_id。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    sid = str(body.get("season_id") or "")
    season = pipeline.drama._get_episode(db, project, sid) if sid else None
    if season is None:
        raise HTTPException(
            status_code=400, detail=L(lang, "请指定有效的季 (season_id)", "Please provide a valid season_id")
        )
    chapters = pipeline.drama._episode_clips(db, project, season)
    if not (0 <= index < len(chapters)):
        raise HTTPException(status_code=404, detail=L(lang, "片段不存在", "Clip not found"))
    pipeline.drama.clear_clips(db, project, season, [index])
    return {"ok": True}


@router.post("/{project_id}/chapters/{index}/move")
async def project_chapter_move(request: Request, project_id: str, index: int, db: Session = Depends(get_db)):
    """上移 / 下移季内第 index 章（body: {season_id, direction}）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    sid = str(body.get("season_id") or "")
    season = pipeline.drama._get_episode(db, project, sid) if sid else None
    if season is None:
        raise HTTPException(
            status_code=400, detail=L(lang, "请指定有效的季 (season_id)", "Please provide a valid season_id")
        )
    chapters = pipeline.drama._episode_clips(db, project, season)
    if not (0 <= index < len(chapters)):
        raise HTTPException(status_code=404, detail=L(lang, "片段不存在", "Clip not found"))
    pipeline.drama.move_clip(db, project, season, index, str(body.get("direction") or ""))
    return {"ok": True}


@router.post("/{project_id}/chapters/{index}/position")
async def chapter_position(request: Request, project_id: str, index: int, db: Session = Depends(get_db)):
    """画布节点坐标持久化（body: {x, y}）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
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
    project = _drama_project(db, project_id, lang)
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
    """保存一个版本快照（前端「存版本」/⌘S）。body：`{text}`，省略则取当前提示词。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    ch = db.query(Chapter).filter(Chapter.project_id == project.id, Chapter.index == index).first()
    if ch is None:
        raise HTTPException(status_code=404, detail=L(lang, "片段不存在", "Clip not found"))
    text = body.get("text")
    v = ChapterVersion(chapter_id=ch.id, ts=_now(), text=(ch.prompt if text is None else str(text)))
    db.add(v)
    db.commit()
    return {"ok": True, "id": v.id, "ts": v.ts}


@router.post("/{project_id}/chapters/{index}/versions/{version_id}/restore")
async def restore_version(
    request: Request, project_id: str, index: int, version_id: int, db: Session = Depends(get_db)
):
    """章节回退到指定版本（短剧恢复摘要）。"""
    lang = _lang(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    ch = db.query(Chapter).filter(Chapter.project_id == project.id, Chapter.index == index).first()
    if ch is None:
        raise HTTPException(status_code=404, detail=L(lang, "章节不存在", "Chapter not found"))
    v = db.get(ChapterVersion, version_id)
    if v is None or v.chapter_id != ch.id:
        raise HTTPException(status_code=404, detail=L(lang, "版本不存在", "Version not found"))
    ch.summary = v.text or ""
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
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    return {"ideas": _ideas_view(db, project.id)}


@router.post("/{project_id}/ideas")
async def create_idea(request: Request, project_id: str, db: Session = Depends(get_db)):
    """新建灵感便签（body: {text, x, y}）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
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
    project = _drama_project(db, project_id, lang)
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
    project = _drama_project(db, project_id, lang)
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
    project = _drama_project(db, project_id, lang)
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
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    return {"bible": _bible_view(db, project.id)}


@router.post("/{project_id}/bible")
async def create_bible(request: Request, project_id: str, db: Session = Depends(get_db)):
    """新建设定条目（body: {kind, name, note}）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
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
    project = _drama_project(db, project_id, lang)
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
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    entry = db.get(BibleEntry, entry_id)
    if entry is None or entry.project_id != project.id:
        raise HTTPException(status_code=404, detail=L(lang, "条目不存在", "Bible entry not found"))
    db.delete(entry)
    db.commit()
    return {"ok": True}


# ---------------- 封面 / 大纲 ----------------
@router.post("/{project_id}/first-image")
def project_first_image_upload(
    request: Request, project_id: str, file: UploadFile = File(...), db: Session = Depends(get_db)
):
    """上传封面（作品封面；可选作为第 1 章参考图）。"""
    lang = _lang(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    data = file.file.read(MAX_IMAGE_UPLOAD + 1)
    if not data:
        raise HTTPException(status_code=400, detail=L(lang, "文件为空", "File is empty"))
    if len(data) > MAX_IMAGE_UPLOAD:
        raise HTTPException(
            status_code=400, detail=L(lang, "文件过大（上限 20MB）", "File too large (20MB max)")
        )
    ext = Path(file.filename or "").suffix.lower()
    if ext not in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
        raise HTTPException(
            status_code=400,
            detail=L(
                lang, "请上传图片文件（png/jpg/webp/gif）", "Please upload an image file (png/jpg/webp/gif)"
            ),
        )
    dest = MEDIA_DIR / f"first_{project.id}{ext}"
    dest.write_bytes(data)
    pipeline.drama.set_first_image_path(db, project, str(dest))
    return {"ok": True, "url": _media_url(str(dest))}


@router.post("/{project_id}/first-image/generate")
async def project_first_image_generate(request: Request, project_id: str, db: Session = Depends(get_db)):
    """提示词生成封面（prompt 为空时由 LLM 依据一句话创意+风格自动撰写）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    try:
        project = await pipeline.drama.generate_first_image(
            db,
            project,
            str(body.get("prompt") or ""),
            lang=lang,
            include_title=bool(body.get("include_title", True)),
        )
    except Exception as e:
        raise HTTPException(
            status_code=400, detail=L(lang, f"【生成封面】失败：{e}", f"[Generate cover] failed: {e}")
        )
    return {"ok": True}


# ---------------- 季封面 ----------------
@router.post("/{project_id}/seasons/{season_id}/first-image")
def season_first_image_upload(
    request: Request,
    project_id: str,
    season_id: str,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    """上传季封面。"""
    lang = _lang(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    season = pipeline.drama._get_episode(db, project, season_id)
    if season is None:
        raise HTTPException(status_code=404, detail=L(lang, "集不存在", "Episode not found"))
    data = file.file.read(MAX_IMAGE_UPLOAD + 1)
    if not data:
        raise HTTPException(status_code=400, detail=L(lang, "文件为空", "File is empty"))
    if len(data) > MAX_IMAGE_UPLOAD:
        raise HTTPException(
            status_code=400, detail=L(lang, "文件过大（上限 20MB）", "File too large (20MB max)")
        )
    ext = Path(file.filename or "").suffix.lower()
    if ext not in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
        raise HTTPException(
            status_code=400,
            detail=L(
                lang, "请上传图片文件（png/jpg/webp/gif）", "Please upload an image file (png/jpg/webp/gif)"
            ),
        )
    dest = MEDIA_DIR / f"seasonfirst_{season.id}{ext}"
    dest.write_bytes(data)
    pipeline.drama.set_episode_first_image_path(db, project, season, str(dest))
    return {"ok": True, "url": _media_url(str(dest))}


@router.post("/{project_id}/seasons/{season_id}/first-image/generate")
async def season_first_image_generate(
    request: Request, project_id: str, season_id: str, db: Session = Depends(get_db)
):
    """提示词生成季封面（prompt 为空时由 LLM 依据季大纲/季角色自动撰写并叠加季名）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    season = pipeline.drama._get_episode(db, project, season_id)
    if season is None:
        raise HTTPException(status_code=404, detail=L(lang, "集不存在", "Episode not found"))
    try:
        season = await pipeline.drama.generate_episode_first_image(
            db,
            project,
            season,
            str(body.get("prompt") or ""),
            lang=lang,
            include_title=bool(body.get("include_title", True)),
        )
    except Exception as e:
        raise HTTPException(
            status_code=400,
            detail=L(lang, f"【生成季封面】失败：{e}", f"[Generate season cover] failed: {e}"),
        )
    return {"ok": True}


@router.post("/{project_id}/first-image/overlay-title")
async def project_first_image_overlay_title(request: Request, project_id: str, db: Session = Depends(get_db)):
    """把作品标题叠加到现有封面上（PIL 合成；可传位置/字号/样式/颜色；不重新生图）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    try:
        project = pipeline.drama.overlay_first_image_title(db, project, lang, _overlay_opts(body))
    except Exception as e:
        raise HTTPException(
            status_code=400, detail=L(lang, f"【叠加标题】失败：{e}", f"[Overlay title] failed: {e}")
        )
    return {"ok": True, "url": _media_url(project.first_image or "")}


@router.post("/{project_id}/seasons/{season_id}/first-image/ref")
async def season_cover_ref(request: Request, project_id: str, season_id: str, db: Session = Depends(get_db)):
    """设置是否把季封面作为本季第 1 章参考（漫画 img2img / 短剧首帧）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    season = pipeline.drama._get_episode(db, project, season_id)
    if season is None:
        raise HTTPException(status_code=404, detail=L(lang, "集不存在", "Episode not found"))
    enabled = bool(body.get("enabled"))
    pipeline.drama.set_episode_cover_ref(db, project, season, enabled)
    return {"ok": True, "enabled": enabled}


@router.post("/{project_id}/seasons/{season_id}/first-image/overlay-title")
async def season_first_image_overlay_title(
    request: Request, project_id: str, season_id: str, db: Session = Depends(get_db)
):
    """把季名叠加到现有季封面上（PIL 合成；可传位置/字号/样式/颜色；不重新生图）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    season = pipeline.drama._get_episode(db, project, season_id)
    if season is None:
        raise HTTPException(status_code=404, detail=L(lang, "集不存在", "Episode not found"))
    try:
        season = pipeline.drama.overlay_episode_first_image_title(
            db, project, season, lang, _overlay_opts(body)
        )
    except Exception as e:
        raise HTTPException(
            status_code=400, detail=L(lang, f"【叠加季名】失败：{e}", f"[Overlay season name] failed: {e}")
        )
    return {"ok": True, "url": _media_url(season.first_image or "")}


@router.post("/{project_id}/seasons/{season_id}/characters/{char_id}/image")
def season_char_image_upload(
    request: Request,
    project_id: str,
    season_id: str,
    char_id: str,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    """上传季角色参考图（季角色页：供各章保持角色形象一致）。"""
    lang = _lang(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    season = _get_season_any(db, project, season_id, lang)
    if season is None:
        raise HTTPException(status_code=404, detail=L(lang, "季不存在", "Season not found"))
    data = file.file.read(MAX_IMAGE_UPLOAD + 1)
    if not data:
        raise HTTPException(status_code=400, detail=L(lang, "文件为空", "File is empty"))
    if len(data) > MAX_IMAGE_UPLOAD:
        raise HTTPException(
            status_code=400, detail=L(lang, "文件过大（上限 20MB）", "File too large (20MB max)")
        )
    ext = Path(file.filename or "").suffix.lower()
    if ext not in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
        raise HTTPException(
            status_code=400,
            detail=L(
                lang, "请上传图片文件（png/jpg/webp/gif）", "Please upload an image file (png/jpg/webp/gif)"
            ),
        )
    dest = MEDIA_DIR / f"char_{season.id}_{char_id}{ext}"
    dest.write_bytes(data)
    try:
        pipeline.drama.set_char_image(db, project, season, char_id, str(dest))
    except Exception as e:
        dest.unlink(missing_ok=True)
        raise HTTPException(
            status_code=400,
            detail=L(lang, f"【上传角色参考图】失败：{e}", f"[Upload character image] failed: {e}"),
        )
    return {"ok": True, "url": _media_url(str(dest))}


@router.delete("/{project_id}/seasons/{season_id}/characters/{char_id}/image")
def season_char_image_delete(
    request: Request, project_id: str, season_id: str, char_id: str, db: Session = Depends(get_db)
):
    """清除季角色参考图（连同删除文件）。"""
    lang = _lang(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    season = _get_season_any(db, project, season_id, lang)
    if season is None:
        raise HTTPException(status_code=404, detail=L(lang, "季不存在", "Season not found"))
    try:
        pipeline.drama.set_char_image(db, project, season, char_id, "")
    except Exception as e:
        raise HTTPException(
            status_code=400,
            detail=L(lang, f"【清除角色参考图】失败：{e}", f"[Remove character image] failed: {e}"),
        )
    return {"ok": True}


@router.post("/{project_id}/seasons/{season_id}/characters/{char_id}/gen-desc")
async def season_char_gen_desc(
    request: Request, project_id: str, season_id: str, char_id: str, db: Session = Depends(get_db)
):
    """AI 生成单个季角色的形象/性格描述（有参考图且 LLM 勾选视觉时以图为准）。"""
    lang = _lang(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    season = _get_season_any(db, project, season_id, lang)
    if season is None:
        raise HTTPException(status_code=404, detail=L(lang, "季不存在", "Season not found"))
    try:
        desc = await pipeline.drama.gen_char_description(db, project, season, char_id, lang)
    except Exception as e:
        raise HTTPException(
            status_code=400,
            detail=L(lang, f"【生成角色描述】失败：{e}", f"[Generate character description] failed: {e}"),
        )
    return {"ok": True, "description": desc}


@router.patch("/{project_id}/characters")
async def project_characters_save(request: Request, project_id: str, db: Session = Depends(get_db)):
    """保存全局角色（项目级；季角色只保存本季新增且不在全局中的人物）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    raw = body.get("characters")
    if not isinstance(raw, list):
        raise HTTPException(status_code=400, detail=L(lang, "角色列表格式错误", "Invalid character list"))
    try:
        chars = pipeline.drama.save_project_chars(db, project, raw)
    except Exception as e:
        raise HTTPException(
            status_code=400, detail=L(lang, f"保存全局角色失败：{e}", f"Save global characters failed: {e}")
        )
    return {"ok": True, "characters": chars}


@router.post("/{project_id}/characters/{char_id}/gen-desc")
async def project_character_gen_desc(
    request: Request, project_id: str, char_id: str, db: Session = Depends(get_db)
):
    """AI 生成单个全局角色的形象/性格描述（纯文本）。"""
    lang = _lang(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    try:
        desc = await pipeline.drama.gen_project_char_description(db, project, char_id, lang)
    except Exception as e:
        raise HTTPException(
            status_code=400,
            detail=L(lang, f"【生成角色描述】失败：{e}", f"[Generate character description] failed: {e}"),
        )
    return {"ok": True, "description": desc}


@router.post("/{project_id}/characters/{char_id}/move")
async def project_character_move(
    request: Request, project_id: str, char_id: str, db: Session = Depends(get_db)
):
    """全局角色 <-> 指定集角色 迁移；body: {season_id, to: 'global'|'season'}。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    season = pipeline.drama._get_episode(db, project, str(body.get("season_id") or ""))
    if season is None:
        raise HTTPException(status_code=404, detail=L(lang, "集不存在", "Episode not found"))
    try:
        char = pipeline.drama.move_character(
            db, project, season, char_id, to_global=str(body.get("to") or "") == "global"
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"ok": True, "character": char}


@router.post("/{project_id}/outline")
async def project_outline_save(request: Request, project_id: str, db: Session = Depends(get_db)):
    """保存总体页手动编辑：全局要求（风格 + 要点）/ 默认分辨率 / 评分设置（章节与角色按季编辑，见 /seasons）。"""
    lang = _lang(request)
    body = await _json_body(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    try:
        pipeline.drama.save_outline(
            db,
            project,
            global_prompt=body.get("global_prompt"),
            res_width=body.get("res_width"),
            res_height=body.get("res_height"),
            auto_score=body.get("auto_score"),
            score_min=body.get("score_min"),
            auto_redo=body.get("auto_redo"),
            stop_on_low=body.get("stop_on_low"),
        )
    except Exception as e:
        raise HTTPException(
            status_code=400, detail=L(lang, f"保存大纲失败：{e}", f"Save outline failed: {e}")
        )
    return {"ok": True}


# ---------------- 导出（ZIP / PDF） ----------------
@router.get("/{project_id}/export/zip")
def project_export_zip(
    request: Request, project_id: str, season_id: str | None = None, db: Session = Depends(get_db)
):
    """导出 ZIP（短剧）：只打包本季/全部片段视频（不夹带剧本/提示词等文本）；season_id 非空时仅导出该季片段。"""
    lang = _lang(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    season = None
    if season_id:
        season = pipeline.drama._get_episode(db, project, season_id)
        if season is None:
            raise HTTPException(status_code=404, detail=L(lang, "集不存在", "Episode not found"))
    try:
        path, fname = pipeline.drama.export_zip(db, project, season)
    except Exception as e:
        raise HTTPException(status_code=400, detail=L(lang, f"导出 ZIP 失败：{e}", f"Export ZIP failed: {e}"))
    return FileResponse(path, filename=fname, media_type="application/zip")


@router.get("/{project_id}/export/video")
def project_export_video(
    request: Request,
    project_id: str,
    season_id: str | None = None,
    preview: int = 0,
    db: Session = Depends(get_db),
):
    """合成视频导出（短剧）：把该季各章视频按章序首尾相接为一段 mp4。
    preview=1：以 inline 返回（浏览器新标签直接预览，不触发下载）。"""
    lang = _lang(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    season = None
    if season_id:
        season = pipeline.drama._get_episode(db, project, season_id)
        if season is None:
            raise HTTPException(status_code=404, detail=L(lang, "集不存在", "Episode not found"))
    try:
        path, fname = pipeline.drama.export_video(db, project, season)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=L(lang, str(e), str(e)))
    except Exception as e:
        raise HTTPException(
            status_code=400, detail=L(lang, f"合成视频失败：{e}", f"Compose video failed: {e}")
        )
    return FileResponse(
        path,
        media_type="video/mp4",
        filename=fname,
        content_disposition_type="inline" if preview else "attachment",
    )


@router.get("/{project_id}/export/pdf")
def project_export_pdf(
    request: Request,
    project_id: str,
    season_id: str | None = None,
    preview: int = 0,
    db: Session = Depends(get_db),
):
    """短剧不再支持 PDF：一律 400，提示改用「合成视频」。保留路由以兼容旧调用。"""
    lang = _lang(request)
    project = _drama_project(db, project_id, lang)
    if project is None:
        raise HTTPException(status_code=404, detail=L(lang, "项目不存在", "Project not found"))
    msg = L(
        lang,
        "短剧为视频，请使用「合成视频」导出（不再支持 PDF）",
        'Drama is video; use "Compose video" to export (PDF is no longer supported).',
    )
    raise HTTPException(status_code=400, detail=msg)
