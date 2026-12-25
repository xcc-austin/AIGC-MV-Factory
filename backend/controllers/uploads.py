from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, File, Query, Request, UploadFile, status
from fastapi.responses import FileResponse

from schemas.upload import UploadReference
from services.auth import database_session, require_user
from services.uploads import get_upload, inspect_audio_meta, list_uploads, save_upload, upload_abs_path


router = APIRouter(prefix="/uploads", tags=["uploads"])


@router.get("", response_model=list[UploadReference])
def uploads(
    request: Request,
    kind: str | None = Query(default=None),
    db=Depends(database_session),
):
    return list_uploads(db, require_user(request, db), kind=kind)


@router.post("", response_model=UploadReference, status_code=status.HTTP_201_CREATED)
async def upload_file(
    request: Request,
    file: UploadFile = File(...),
    db=Depends(database_session),
):
    return await save_upload(db, require_user(request, db), file)


@router.get("/{upload_id}/content")
def upload_content(upload_id: UUID, request: Request, db=Depends(database_session)):
    record = get_upload(db, str(upload_id), require_user(request, db))
    return FileResponse(
        upload_abs_path(record),
        media_type=record.media_type,
        filename=record.filename,
        content_disposition_type="inline",
    )


@router.get("/{upload_id}/audio-meta")
def upload_audio_meta(upload_id: UUID, request: Request, db=Depends(database_session)):
    return inspect_audio_meta(db, require_user(request, db), str(upload_id))
