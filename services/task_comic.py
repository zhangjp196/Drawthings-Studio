"""漫画后台任务协调器。

负责独立数据库会话、任务状态落库、SSE 事件适配与取消收尾；
业务执行仍由 `pipeline.comic` 完成。短剧对应模块为 `task_drama.py`，
两条线刻意重复，不抽取共享业务基座。
"""

import json as _json
from pathlib import Path

from db import SessionLocal
from i18n import L
from models import Project, ProjectJob, Season
from services import events as E
from services import jobs, task_manager
from services.api_common import _media_url
from services.jobs import JobCancelled
from services.pipeline_common import _now
from services.runtime import pipeline
from services.task_snapshots import project_job_snapshot


def _finish_project_job(db, job: ProjectJob, status: str, error: str = "") -> None:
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


def _make_job_updater(db, job: ProjectJob, project: Project):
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


async def run_project_action(
    job_id: str, project_id: str, season_id: str, step: str, body: dict, lang: str
) -> None:
    """后台执行逐章推进（生成画面 / 章节规划 / 批量评分），事件经 task_manager 广播。"""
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

    async def score_cb(ch, score, note, rd):
        note = note or ""
        phase = str(note) if score is None else "result"
        if note == "stopped":
            phase = "stopped"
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
        task_manager.publish(
            job_id,
            E.CHAPTER,
            {"index": ch.index, "title": ch.title or "", "summary": ch.summary or "", "status": ch.status},
        )

    try:
        if step == "chapters":
            raw = body.get("indices")
            indices = [int(x) for x in raw] if raw else None
            await pipeline.comic.step_chapters_stream(
                db,
                project,
                season,
                lang=lang,
                count_min=int(body.get("count_min") or 0),
                count_max=int(body.get("count_max") or 0),
                indices=indices,
                mode=str(body.get("mode") or "replan"),
                progress_cb=progress_cb,
                chapter_done_cb=plan_cb,
                cancel_event=control.event,
            )
        elif step == "score":
            raw = body.get("indices")
            indices = [int(x) for x in raw] if raw else None
            chapters = pipeline.comic._season_chapters(db, project, season)
            targets = (
                list(enumerate(chapters))
                if indices is None
                else [(i, chapters[i]) for i in indices if 0 <= i < len(chapters)]
            )
            for pos, (i, ch) in enumerate(targets, start=1):
                control.check()
                await progress_cb(pos, len(targets), ch.title)
                await score_cb(ch, None, "scoring", 0)
                try:
                    score, note = await pipeline.comic.llm_score_chapter(db, project, season, i, lang)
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
            indices = [int(x) for x in raw] if raw else None
            await pipeline.comic.step_generate(
                db,
                project,
                season,
                indices=indices,
                lang=lang,
                progress_cb=progress_cb,
                chapter_done_cb=chapter_cb,
                score_cb=score_cb,
                cancel_event=control.event,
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
            msg, msg_en = "规划章节失败：", "Planning chapters failed: "
        elif step == "score":
            msg, msg_en = "批量评分失败：", "Batch scoring failed: "
        else:
            msg, msg_en = "生成画面失败：", "Generation failed: "
        _job(status="error", error=str(e), finished=True)
        task_manager.publish(job_id, E.ERROR, {"message": L(lang, msg + str(e), msg_en + str(e))})
    finally:
        jobs.pop(job_id)
        db.close()


async def run_document_import(
    job_id: str, project_id: str, season_id: str, path: str, filename: str, lang: str
) -> None:
    """后台解析文档：逐块调 LLM 拆章，逐章广播 import_item，结果写入 job.result。"""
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
        items = await pipeline.comic.import_chapters_preview(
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
        _job(status="done", note=f"{len(items)} 章", finished=True)
        task_manager.publish(job_id, E.DONE, {"count": len(items)})
    except JobCancelled:
        _job(status="cancelled", note="已取消", finished=True)
        task_manager.publish(job_id, E.DONE, {"status": "", "cancelled": True})
    except Exception as e:
        _job(status="error", error=str(e), finished=True)
        task_manager.publish(
            job_id,
            E.ERROR,
            {"message": L(lang, f"解析文档失败：{e}", f"Failed to parse the document: {e}")},
        )
    finally:
        jobs.pop(job_id)
        db.close()


async def run_single_generate(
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
        await pipeline.comic.step_generate(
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


async def run_single_score(job_id: str, project_id: str, season_id: str, index: int, lang: str) -> None:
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
        chapters = pipeline.comic._season_chapters(db, project, season)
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
        score, note = await pipeline.comic.llm_score_chapter(db, project, season, index, lang)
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


__all__ = [
    "run_document_import",
    "run_project_action",
    "run_single_generate",
    "run_single_score",
]
