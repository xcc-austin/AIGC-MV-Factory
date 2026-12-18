from __future__ import annotations

import logging
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from agents.specialists.visual_critic import review_rendered_stills
from config.settings import ROOT_DIR, settings
from domain.schemas import MVJob, MVJobCreate, RenderCallbackPayload, StyleProfileCreate
from infrastructure.cache.redis_client import redis_bus
from infrastructure.mq.rabbitmq import QUEUE_PIPELINE_RUN, QUEUE_RENDER_EXECUTE, rabbitmq_client
from models.orm import MVJobRecord, StyleProfileRecord
from services.uploads import get_upload
from workflows.mv_factory import _append_log_and_broadcast, run_mv_pipeline_for_job


logger = logging.getLogger("mvfactory.jobs")


def _to_public(record: MVJobRecord) -> MVJob:
    cached = redis_bus.get_job_progress(record.id)
    status_val = str(cached.get("status", record.status)) if cached else record.status
    progress_val = int(cached.get("stage_progress", record.stage_progress)) if cached else record.stage_progress
    message_val = str(cached.get("current_message", record.current_message)) if cached else record.current_message
    output_url = f"/api/jobs/{record.id}/video" if record.output_video_path else None
    still_urls = [f"/api/jobs/{record.id}/stills/{idx}" for idx in range(len(record.preview_still_paths or []))]
    return MVJob(
        id=UUID(record.id),
        title=record.title,
        artist=record.artist,
        audio_upload_id=UUID(record.audio_upload_id),
        audio_url=f"/api/uploads/{record.audio_upload_id}/content",
        lyrics_text=record.lyrics_text,
        style_profile_id=UUID(record.style_profile_id) if record.style_profile_id else None,
        style_snapshot=dict(record.style_snapshot or {}),
        provider_name=record.provider_name,
        model_name=record.model_name,
        status=status_val,
        stage_progress=progress_val,
        current_message=message_val,
        error_message=record.error_message,
        audio_blueprint=dict(record.audio_blueprint or {}),
        storyboard=dict(record.storyboard or {}),
        generated_assets=list(record.generated_assets or []),
        generated_code_files=list(record.generated_code_files or []),
        qa_report=dict(record.qa_report or {}),
        output_video_url=output_url,
        preview_still_urls=still_urls,
        stage_logs=list(record.stage_logs or []),
        created_at=record.created_at,
        updated_at=record.updated_at,
    )


def _resolve_style_snapshot(db: Session, owner: str, payload: MVJobCreate) -> tuple[str | None, dict[str, Any]]:
    if payload.custom_style is not None:
        return (
            str(payload.style_profile_id) if payload.style_profile_id else None,
            payload.custom_style.model_dump(),
        )
    if payload.style_profile_id is not None:
        record = db.get(StyleProfileRecord, str(payload.style_profile_id))
        if record is None or record.owner != owner:
            raise HTTPException(status_code=404, detail="所选自定义风格不存在")
        return record.id, {
            "name": record.name,
            "description": record.description,
            "visual_prompt": record.visual_prompt,
            "negative_prompt": record.negative_prompt,
            "render_mode": record.render_mode,
            "aspect_ratio": record.aspect_ratio,
            "fps": record.fps,
            "palette": record.palette,
            "typography": record.typography,
            "motion_config": record.motion_config,
            "code_directives": record.code_directives,
            "reference_image_ids": record.reference_image_ids,
        }
    default_style = StyleProfileCreate(
        name="未命名自由风格",
        visual_prompt="Modern high-contrast kinetic typography and luminous audio-reactive geometry",
    )
    return None, default_style.model_dump()


def create_job(db: Session, owner: str, payload: MVJobCreate) -> MVJob:
    audio_record = get_upload(db, str(payload.audio_upload_id), owner)
    if audio_record.kind != "audio":
        raise HTTPException(status_code=422, detail="所选文件不是音频格式")

    style_id, style_snapshot = _resolve_style_snapshot(db, owner, payload)
    job_id = str(uuid4())
    now = datetime.now(timezone.utc).isoformat()
    record = MVJobRecord(
        id=job_id,
        owner=owner,
        title=payload.title.strip(),
        artist=payload.artist.strip(),
        audio_upload_id=audio_record.id,
        lyrics_text=payload.lyrics_text,
        style_profile_id=style_id,
        style_snapshot=style_snapshot,
        provider_name=payload.provider_name or settings.DEFAULT_MODEL_PROVIDER,
        model_name=payload.model_name,
        status="queued",
        stage_progress=3,
        current_message="任务已进入工厂队列，等待 Worker 领取...",
        stage_logs=[{"ts": now, "stage": "queued", "progress": 3, "message": "任务已创建并进入调度队列"}],
    )
    db.add(record)
    db.commit()
    db.refresh(record)

    dispatch_job(job_id)
    return _to_public(record)


def dispatch_job(job_id: str) -> None:
    published = False
    if settings.QUEUE_DISPATCH_MODE == "rabbitmq":
        published = rabbitmq_client.publish(QUEUE_PIPELINE_RUN, {"job_id": job_id})

    if not published:
        logger.info("dispatching_job_inline job_id=%s", job_id)
        if settings.APP_ENV == "test":
            run_mv_pipeline_for_job(job_id)
        else:
            threading.Thread(target=run_mv_pipeline_for_job, args=(job_id,), daemon=True).start()


def retry_render_only(db: Session, owner: str, job_id: str) -> MVJob:
    record = get_job_record(db, owner, job_id)
    bundle_path = ROOT_DIR / "workspace" / "jobs" / record.id / "render_bundle.json"
    if not bundle_path.is_file():
        dispatch_job(record.id)
    else:
        dispatched = rabbitmq_client.publish(
            QUEUE_RENDER_EXECUTE,
            {
                "job_id": record.id,
                "phase": "still_qa_then_render",
                "bundle_path": str(bundle_path),
                "short_id": record.id.replace("-", "")[:12],
            },
        )
        if not dispatched:
            raise HTTPException(status_code=503, detail="RabbitMQ 渲染队列未连接，请先启动 RabbitMQ 与 render-worker")
        _append_log_and_broadcast(
            record.id,
            status="rendering",
            progress=85,
            message="已重新投递至 RabbitMQ [mv.render.execute] 渲染队列...",
        )
    db.refresh(record)
    return _to_public(record)


def list_jobs(db: Session, owner: str) -> list[MVJob]:
    records = db.scalars(
        select(MVJobRecord).where(MVJobRecord.owner == owner).order_by(MVJobRecord.created_at.desc())
    ).all()
    return [_to_public(item) for item in records]


def get_job_record(db: Session, owner: str, job_id: str) -> MVJobRecord:
    record = db.get(MVJobRecord, job_id)
    if record is None or record.owner != owner:
        raise HTTPException(status_code=404, detail="MV 任务不存在")
    return record


def get_job(db: Session, owner: str, job_id: str) -> MVJob:
    return _to_public(get_job_record(db, owner, job_id))


def delete_job(db: Session, owner: str, job_id: str) -> None:
    record = get_job_record(db, owner, job_id)
    db.delete(record)
    db.commit()


def handle_render_callback(db: Session, payload: RenderCallbackPayload) -> dict[str, Any]:
    """Receive progress, QA stills, compile errors, or final MP4 notification from Node Remotion Worker."""
    record = db.get(MVJobRecord, payload.job_id)
    if record is None:
        raise HTTPException(status_code=404, detail="MV 任务不存在")

    if payload.phase == "progress":
        _append_log_and_broadcast(
            record.id,
            status="rendering",
            progress=max(85, min(99, payload.progress)),
            message=payload.message or f"Remotion 渲染中 {payload.progress}%...",
        )
        return {"ok": True, "action": "continue"}

    if payload.phase == "compile_error":
        _append_log_and_broadcast(
            record.id,
            status="failed",
            progress=0,
            message="TypeScript 编译门禁未通过",
            extra={"error_message": payload.error_detail},
        )
        return {"ok": True, "action": "failed"}

    if payload.phase == "still_qa":
        abs_stills = [ROOT_DIR / rel for rel in payload.still_paths]
        report = review_rendered_stills(
            still_paths=abs_stills,
            style=dict(record.style_snapshot or {}),
            provider_name=record.provider_name,
            model_name=record.model_name,
        )
        _append_log_and_broadcast(
            record.id,
            status="rendering" if report.passed else "qa_verifying",
            progress=90 if report.passed else 82,
            message=f"视觉审片{'通过' if report.passed else '发现问题'}：{report.summary}",
            extra={
                "preview_still_paths": payload.still_paths,
                "qa_report": report.model_dump(),
            },
        )
        return {"ok": True, "passed": report.passed, "report": report.model_dump()}

    if payload.phase == "final_render":
        if payload.success and payload.output_video_path:
            _append_log_and_broadcast(
                record.id,
                status="completed",
                progress=100,
                message="MV 渲染与音频合成完成，可以立即预览与下载！",
                extra={"output_video_path": payload.output_video_path, "error_message": ""},
            )
        else:
            _append_log_and_broadcast(
                record.id,
                status="failed",
                progress=0,
                message=f"Remotion 渲染失败：{payload.error_detail}",
                extra={"error_message": payload.error_detail},
            )
        return {"ok": True}

    return {"ok": True}
