"""微创作后台任务协调器。

负责独立数据库会话、任务状态落库、SSE 事件适配与取消收尾；
会话推理、重跑与评分仍由 `micro_agent.py` 完成。
"""

import asyncio
import json
import logging
from functools import partial

from config_store import ConfigStore
from db import SessionLocal
from i18n import L
from models import GenerationJob, MicroMessage, MicroSession, MicroWork
from services import events as E
from services import jobs, task_manager
from services.api_common import MEDIA_DIR
from services.drawthings import extract_last_frame
from services.media_files import media_path_from_url
from services.micro_agent import (
    is_video_path,
    llm_score_media,
    run_micro_chat,
    run_regenerate,
)
from services.micro_parts import dump_parts, load_parts
from services.pipeline import _now
from services.pipeline_common import run_sync
from services.task_snapshots import micro_job_snapshot


def _history_limit(llm_cfg) -> int:
    """上下文越长，一次多取一些历史；最终仍由 trim_history 按 token 预算裁剪。"""
    context = int(getattr(llm_cfg, "context_length", 0) or 0)
    if context <= 0:
        return 20
    return min(200, max(20, context // 100))


def _history_for(db, session_id: str, before_index: int, limit: int = 20) -> list[dict]:
    """取某条消息之前最近 N 条历史（附图转回磁盘路径，供多模态入图）。"""
    rows = (
        db.query(MicroMessage)
        .filter(MicroMessage.session_id == session_id, MicroMessage.index < before_index)
        .order_by(MicroMessage.index.desc())
        .limit(limit)
        .all()
    )
    history = []
    for row in reversed(rows):
        images = []
        if row.images:
            try:
                for url in json.loads(row.images):
                    path = MEDIA_DIR / str(url).rsplit("/", 1)[-1].split("?")[0]
                    if path.exists():
                        images.append(str(path))
            except (ValueError, TypeError):
                pass
        history.append({"role": row.role, "content": row.content, "images": images})
    return history


def _job_inputs(db, job_id: str, work_id: str, session_id: str = ""):
    """后台任务输入（control/job/work/session）；任一缺失则清理并返回 None。"""
    control = jobs.get(job_id)
    job = db.get(GenerationJob, job_id)
    work = db.get(MicroWork, work_id)
    session = db.get(MicroSession, session_id) if session_id else None
    if control is None or job is None or work is None or (session_id and session is None):
        jobs.pop(job_id)
        db.close()
        return None
    return control, job, work, session


def _make_job_updater(db, job: GenerationJob, work: MicroWork):
    """任务状态更新器：写库 + 广播快照（任务中心实时刷新）。"""

    def _job(status=None, note=None, error=None, media=None, finished=False):
        try:
            if status:
                job.status = status
            if note is not None:
                job.note = str(note)[:500]
            if error is not None:
                job.error = str(error)[:2000]
            if media:
                job.media = str(media)[:10]
            job.updated_at = _now()
            if finished:
                job.finished_at = _now()
            db.commit()
        except Exception:
            try:
                db.rollback()
            except Exception:
                pass
        task_manager.publish_job(micro_job_snapshot(job, work))

    return _job


def _finish_job(_job, control, sink) -> None:
    """结束任务：取消优先，其次错误，否则完成。"""
    if control.cancelled:
        _job(status="cancelled", note="已取消", finished=True)
    elif sink is not None and sink.error:
        _job(status="error", error=sink.error, finished=True)
    else:
        _job(status="done", note="完成", finished=True)


async def run_micro_chat_job(
    job_id: str,
    work_id: str,
    session_id: str,
    assistant_id: int,
    user_idx: int,
    message: str,
    image_paths: list[str],
    quoted_ref: str,
    lang: str,
) -> None:
    """后台执行一轮微创作对话（独立会话；事件经 SSE 广播）。"""
    db = SessionLocal()
    inputs = _job_inputs(db, job_id, work_id, session_id)
    if inputs is None:
        return
    control, job, work, session = inputs
    _job = _make_job_updater(db, job, work)
    cs = ConfigStore(db)
    llm_cfg = cs.get_llm(work.llm_config_id or "")
    dt_cfg = cs.get_drawthing(work.drawthings_config_id) if work.drawthings_config_id else None

    def _on_event(event, data) -> None:
        data = data or {}
        if event == E.TOOL:
            _job(note=data.get("label", ""), media=data.get("media", ""))
        elif event == E.TOOL_STATUS:
            _job(note=data.get("message", ""))
        elif event == E.MEDIA:
            _job(note="已生成", media=data.get("media", ""))

    sink = task_manager.EventSink(job_id, on_event=_on_event)
    try:
        await run_micro_chat(
            sink,
            db=db,
            session=session,
            work=work,
            llm_cfg=llm_cfg,
            dt_cfg=dt_cfg,
            img_paths=image_paths,
            user_message=message,
            history=_history_for(db, session_id, user_idx, limit=_history_limit(llm_cfg)),
            assistant_idx=user_idx + 1,
            lang=lang,
            cancel_event=control.event,
            assistant_id=assistant_id,
            quoted_ref=quoted_ref,
        )
        sink.flush()
        _finish_job(_job, control, sink)
        task_manager.publish(job_id, E.DONE, {"cancelled": control.cancelled})
    except asyncio.CancelledError:
        raise
    except Exception as e:
        sink.flush()
        _job(status="error", error=str(e), finished=True)
        task_manager.publish(job_id, E.ERROR, {"message": L(lang, f"对话失败：{e}", f"Chat failed: {e}")})
    finally:
        jobs.pop(job_id)
        db.close()


async def run_micro_regenerate_job(
    job_id: str,
    work_id: str,
    session_id: str,
    assistant_id: int,
    kind: str,
    prompt: str,
    width: int,
    height: int,
    seconds: int,
    ref_url: str,
    generation_options: dict,
    negative_prompt: str | None,
    improve: bool,
    score: int,
    note: str,
    lang: str,
) -> None:
    """后台执行一次重跑（跳过 LLM，按参数直接生成）。"""
    db = SessionLocal()
    inputs = _job_inputs(db, job_id, work_id, session_id)
    if inputs is None:
        return
    control, job, work, session = inputs
    _job = _make_job_updater(db, job, work)
    cs = ConfigStore(db)
    llm_cfg = cs.get_llm(work.llm_config_id or "")
    dt_cfg = cs.get_drawthing(work.drawthings_config_id) if work.drawthings_config_id else None

    def _on_event(event, data) -> None:
        data = data or {}
        if event == E.TOOL:
            _job(note=data.get("label", ""), media=data.get("media", ""))
        elif event == E.TOOL_STATUS:
            _job(note=data.get("message", ""))
        elif event == E.MEDIA:
            _job(note="已生成", media=data.get("media", ""))

    sink = task_manager.EventSink(job_id, on_event=_on_event)
    try:
        await run_regenerate(
            sink,
            db=db,
            session=session,
            work=work,
            dt_cfg=dt_cfg,
            assistant_id=assistant_id,
            kind=kind,
            prompt=prompt,
            width=width,
            height=height,
            seconds=seconds,
            ref_url=ref_url,
            generation_options=generation_options,
            negative_prompt=negative_prompt,
            lang=lang,
            cancel_event=control.event,
            llm_cfg=llm_cfg,
            improve=improve,
            score=score,
            note=note,
        )
        sink.flush()
        _finish_job(_job, control, sink)
        task_manager.publish(job_id, E.DONE, {"cancelled": control.cancelled})
    except asyncio.CancelledError:
        raise
    except Exception as e:
        sink.flush()
        _job(status="error", error=str(e), finished=True)
        task_manager.publish(
            job_id, E.ERROR, {"message": L(lang, f"重跑失败：{e}", f"Re-generate failed: {e}")}
        )
    finally:
        jobs.pop(job_id)
        db.close()


async def run_micro_score_job(
    job_id: str, work_id: str, session_id: str, url: str, kind: str, prompt: str, lang: str
) -> None:
    """后台评分：抽末帧（视频）→ LLM 打分 → 写回内容块 → 广播 media_score。"""
    db = SessionLocal()
    inputs = _job_inputs(db, job_id, work_id)
    if inputs is None:
        return
    control, job, work, _ = inputs
    _job = _make_job_updater(db, job, work)
    try:
        llm_cfg = ConfigStore(db).get_llm(work.llm_config_id or "")
        path = media_path_from_url(url)
        if path is None or llm_cfg is None:
            raise ValueError(L(lang, "媒体或 LLM 配置已失效", "Media or LLM config no longer available"))
        image = str(path)
        if kind == "video" or is_video_path(image):
            frame = await run_sync(partial(extract_last_frame, image))
            if not frame:
                raise ValueError(
                    L(
                        lang,
                        "无法提取视频末帧用于评分（需安装 ffmpeg）",
                        "Cannot extract a video frame to score (ffmpeg required)",
                    )
                )
            image = frame
        score, note = await llm_score_media(
            llm_cfg, image, lang, mode=getattr(work, "score_mode", "image"), prompt=prompt
        )
        changed = False
        for message in db.query(MicroMessage).filter(MicroMessage.session_id == session_id).all():
            if not message.parts:
                continue
            blocks = load_parts(message.parts)
            hit = False
            for block in blocks:
                if block.get("type") == "tool" and block.get("url") == url:
                    block["score"] = score
                    block["score_note"] = note
                    hit = True
            if hit:
                message.parts = dump_parts(blocks)
                changed = True
        if changed:
            db.commit()
        _job(status="done", note=f"{score}", finished=True)
        task_manager.publish(job_id, E.MEDIA_SCORE, {"url": url, "media": kind, "score": score, "note": note})
        task_manager.publish(job_id, E.DONE, {"score": score, "note": note})
    except asyncio.CancelledError:
        raise
    except Exception as e:
        logging.getLogger("drawthings").warning("微创作评分失败：%s", e, exc_info=True)
        _job(status="error", error=str(e), finished=True)
        task_manager.publish(job_id, E.ERROR, {"message": L(lang, f"评分失败：{e}", f"Scoring failed: {e}")})
    finally:
        jobs.pop(job_id)
        db.close()


__all__ = [
    "run_micro_chat_job",
    "run_micro_regenerate_job",
    "run_micro_score_job",
]
