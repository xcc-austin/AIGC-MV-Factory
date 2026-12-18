from __future__ import annotations

import re
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from config.settings import ROOT_DIR
from domain.schemas import UploadReference
from models.orm import UploadRecord


AUDIO_SUFFIXES = {".wav", ".mp3", ".flac", ".m4a", ".ogg", ".aac"}
IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
LYRIC_SUFFIXES = {".lrc", ".srt", ".txt"}
MAX_AUDIO_BYTES = 80 * 1024 * 1024
MAX_OTHER_BYTES = 16 * 1024 * 1024


def _safe_filename(filename: str) -> str:
    return re.sub(r"[^A-Za-z0-9._\-\u4e00-\u9fff]", "-", Path(filename).name).strip(".-") or "asset"


def _classify(filename: str) -> str:
    suffix = Path(filename).suffix.lower()
    if suffix in AUDIO_SUFFIXES:
        return "audio"
    if suffix in IMAGE_SUFFIXES:
        return "image"
    if suffix in LYRIC_SUFFIXES:
        return "lyrics"
    raise HTTPException(
        status_code=415,
        detail="仅支持音频(wav/mp3/flac/m4a/ogg)、图片(png/jpg/webp)或歌词文件(lrc/srt/txt)",
    )


def _to_public(record: UploadRecord) -> UploadReference:
    return UploadReference(
        id=UUID(record.id),
        filename=record.filename,
        media_type=record.media_type,
        kind=record.kind,
        size_bytes=record.size_bytes,
        content_url=f"/api/uploads/{record.id}/content",
    )


async def save_upload(db: Session, owner: str, file: UploadFile) -> UploadReference:
    filename = _safe_filename(file.filename or "asset")
    kind = _classify(filename)
    limit = MAX_AUDIO_BYTES if kind == "audio" else MAX_OTHER_BYTES
    content = await file.read(limit + 1)
    if not content:
        raise HTTPException(status_code=422, detail="上传文件不能为空")
    if len(content) > limit:
        raise HTTPException(status_code=413, detail=f"文件超过限制（最大 {limit // (1024 * 1024)} MB）")

    upload_id = str(uuid4())
    suffix = Path(filename).suffix.lower()
    folder = "audio" if kind == "audio" else "uploads"
    stored_path = Path("workspace") / folder / f"{upload_id}{suffix}"
    target = ROOT_DIR / stored_path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(content)

    text_content = content.decode("utf-8", errors="replace")[:32000] if kind == "lyrics" else ""
    record = UploadRecord(
        id=upload_id,
        owner=owner,
        filename=filename,
        media_type=file.content_type or "application/octet-stream",
        kind=kind,
        stored_path=str(stored_path),
        size_bytes=len(content),
        text_content=text_content,
    )
    db.add(record)
    db.commit()
    return _to_public(record)


def get_upload(db: Session, upload_id: str, owner: str | None = None) -> UploadRecord:
    record = db.get(UploadRecord, upload_id)
    if record is None or (owner is not None and record.owner != owner):
        raise HTTPException(status_code=404, detail="文件不存在")
    return record


def list_uploads(db: Session, owner: str, kind: str | None = None) -> list[UploadReference]:
    stmt = select(UploadRecord).where(UploadRecord.owner == owner)
    if kind:
        stmt = stmt.where(UploadRecord.kind == kind)
    records = db.scalars(stmt.order_by(UploadRecord.created_at.desc())).all()
    return [_to_public(item) for item in records]


def upload_abs_path(record: UploadRecord) -> Path:
    path = (ROOT_DIR / record.stored_path).resolve()
    if not path.is_file():
        raise HTTPException(status_code=404, detail="底层文件已丢失")
    return path
