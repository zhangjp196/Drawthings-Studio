"""任务中心快照（类型无关基础设施）。

任务快照同时供路由查询与后台任务更新器广播使用，因此放在服务层，
避免任务执行器反向依赖 API 路由模块。
"""

from models import GenerationJob, MicroWork, Project, ProjectJob


def project_job_snapshot(job: ProjectJob, project: Project | None = None) -> dict:
    """项目任务快照（scope=comic/drama，按项目 kind 区分）。"""
    title = ""
    if project is not None:
        title = project.title or project.origin or ""
    return {
        "id": job.id,
        "scope": (project.kind if project is not None else "project") or "project",
        "target_id": job.project_id,
        "title": title,
        "kind": job.kind or "",
        "status": job.status or "",
        "note": job.note or "",
        "error": job.error or "",
        "media": "",
        "session_id": "",
        "created_at": job.created_at or "",
        "updated_at": job.updated_at or "",
        "finished_at": job.finished_at or "",
    }


def micro_job_snapshot(job: GenerationJob, work: MicroWork | None = None) -> dict:
    """微创作任务快照（scope=micro）。"""
    return {
        "id": job.id,
        "scope": "micro",
        "target_id": job.micro_id,
        "title": (work.title or "") if work is not None else "",
        "kind": job.kind or "",
        "status": job.status or "",
        "note": job.note or "",
        "error": job.error or "",
        "media": job.media or "",
        "session_id": job.session_id or "",
        "created_at": job.created_at or "",
        "updated_at": job.updated_at or "",
        "finished_at": job.finished_at or "",
    }


__all__ = ["micro_job_snapshot", "project_job_snapshot"]
