from __future__ import annotations

import json
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import FileResponse, StreamingResponse

from config.settings import ROOT_DIR
from domain.schemas import MVJob, MVJobCreate, RenderCallbackPayload
from infrastructure.cache.redis_client import redis_bus
from services.auth import database_session, require_user
from services.jobs import (
    cancel_job,
    create_job,
    delete_job,
    get_job,
    get_job_record,
    handle_render_callback,
    list_jobs,
    retry_full_job,
    retry_render_only,
    verify_worker_token,
)


router = APIRouter(prefix="/jobs", tags=["jobs"])


@router.get("", response_model=list[MVJob])
def jobs(request: Request, db=Depends(database_session)):
    return list_jobs(db, require_user(request, db))


@router.post("", response_model=MVJob, status_code=status.HTTP_201_CREATED)
def create(payload: MVJobCreate, request: Request, db=Depends(database_session)):
    return create_job(db, require_user(request, db), payload)


@router.get("/{job_id}", response_model=MVJob)
def detail(job_id: UUID, request: Request, db=Depends(database_session)):
    return get_job(db, require_user(request, db), str(job_id))


@router.post("/{job_id}/retry", response_model=MVJob)
def retry_job(job_id: UUID, request: Request, db=Depends(database_session)):
    return retry_full_job(db, require_user(request, db), str(job_id))


@router.post("/{job_id}/render", response_model=MVJob)
def retrigger_render(job_id: UUID, request: Request, db=Depends(database_session)):
    return retry_render_only(db, require_user(request, db), str(job_id))


@router.post("/{job_id}/cancel", response_model=MVJob)
def cancel(job_id: UUID, request: Request, db=Depends(database_session)):
    return cancel_job(db, require_user(request, db), str(job_id))


@router.delete("/{job_id}")
def remove(job_id: UUID, request: Request, db=Depends(database_session)):
    delete_job(db, require_user(request, db), str(job_id))
    return {"ok": True}


@router.get("/{job_id}/stream")
def stream_job(job_id: UUID, request: Request, db=Depends(database_session)):
    user = require_user(request, db)
    current = get_job(db, user, str(job_id))

    def event_stream():
        initial = {
            "type": "snapshot",
            "job_id": str(job_id),
            "status": current.status,
            "stage_progress": current.stage_progress,
            "current_message": current.current_message,
        }
        yield f"data: {json.dumps(initial, ensure_ascii=False)}\n\n"
        for message in redis_bus.subscribe(f"mv:job:{job_id}:events", timeout_seconds=12.0):
            if message is None:
                yield ": heartbeat\n\n"
            else:
                yield f"data: {message}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/{job_id}/video")
def job_video(job_id: UUID, request: Request, db=Depends(database_session)):
    record = get_job_record(db, require_user(request, db), str(job_id))
    if not record.output_video_path:
        raise HTTPException(status_code=404, detail="视频尚未渲染完成")
    video_path = (ROOT_DIR / record.output_video_path).resolve()
    if not video_path.is_file():
        raise HTTPException(status_code=404, detail="成片文件不存在")
    return FileResponse(video_path, media_type="video/mp4", filename=f"{record.title}.mp4")


@router.get("/{job_id}/stills/{still_index}")
def job_still(job_id: UUID, still_index: int, request: Request, db=Depends(database_session)):
    record = get_job_record(db, require_user(request, db), str(job_id))
    stills = list(record.preview_still_paths or [])
    if still_index < 0 or still_index >= len(stills):
        raise HTTPException(status_code=404, detail="审片截图不存在")
    still_path = (ROOT_DIR / stills[still_index]).resolve()
    if not still_path.is_file():
        raise HTTPException(status_code=404, detail="审片截图文件不存在")
    return FileResponse(still_path, media_type="image/png", content_disposition_type="inline")


@router.post("/internal/render-callback")
def render_callback(payload: RenderCallbackPayload, request: Request, db=Depends(database_session)):
    """Internal worker callback endpoint invoked by Node Remotion Render Worker (token-verified)."""
    verify_worker_token(request.headers.get("X-Worker-Token"))
    return handle_render_callback(db, payload)
