"""小说后台任务协调器。

负责独立数据库会话、任务状态落库、SSE 事件适配与取消收尾；
正文生成仍由 `pipeline_novel` 完成。
"""

from db import SessionLocal
from i18n import L
from models import Project, ProjectJob, Season
from services import events as E
from services import jobs, task_manager
from services.jobs import JobCancelled
from services.pipeline import _now
from services.runtime import novel
from services.task_snapshots import project_job_snapshot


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


async def run_novel_action(job_id: str, project_id: str, season_id: str, body: dict, lang: str) -> None:
    """后台执行正文生成，事件经 task_manager 广播。"""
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
        indices = [int(x) for x in raw] if raw else None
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


__all__ = ["run_novel_action"]
