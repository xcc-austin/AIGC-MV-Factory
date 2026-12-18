from __future__ import annotations

import re
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from config.settings import ROOT_DIR, settings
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


def _validate_magic_bytes(kind: str, suffix: str, head: bytes) -> None:
    if len(head) < 4:
        raise HTTPException(status_code=422, detail="文件内容过短或已损坏，无法解析")
    if kind == "audio":
        if suffix == ".wav" and not (head[:4] == b"RIFF" and len(head) >= 12 and head[8:12] == b"WAVE"):
            raise HTTPException(status_code=422, detail="不是有效的 WAV 音频文件（文件头校验失败）")
        if suffix == ".flac" and head[:4] != b"fLaC":
            raise HTTPException(status_code=422, detail="不是有效的 FLAC 音频文件（文件头校验失败）")
        if suffix == ".ogg" and head[:4] != b"OggS":
            raise HTTPException(status_code=422, detail="不是有效的 OGG 音频文件（文件头校验失败）")
        if suffix == ".mp3" and not (head[:3] == b"ID3" or (head[0] == 0xFF and (head[1] & 0xE0) == 0xE0)):
            raise HTTPException(status_code=422, detail="不是有效的 MP3 音频文件（文件头校验失败）")
    elif kind == "image":
        if suffix == ".png" and head[:8] != b"\x89PNG\r\n\x1a\n":
            raise HTTPException(status_code=422, detail="不是有效的 PNG 图片文件")
        if suffix in {".jpg", ".jpeg"} and head[:2] != b"\xff\xd8":
            raise HTTPException(status_code=422, detail="不是有效的 JPEG 图片文件")
        if suffix == ".webp" and not (head[:4] == b"RIFF" and len(head) >= 12 and head[8:12] == b"WEBP"):
            raise HTTPException(status_code=422, detail="不是有效的 WEBP 图片文件")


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
    suffix = Path(filename).suffix.lower()
    limit = MAX_AUDIO_BYTES if kind == "audio" else MAX_OTHER_BYTES
    content = await file.read(limit + 1)
    if not content:
        raise HTTPException(status_code=422, detail="上传文件不能为空")
    if len(content) > limit:
        raise HTTPException(status_code=413, detail=f"文件超过限制（最大 {limit // (1024 * 1024)} MB）")

    _validate_magic_bytes(kind, suffix, content[:16])

    upload_id = str(uuid4())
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


def inspect_audio_meta(db: Session, owner: str, upload_id: str) -> dict[str, Any]:
    """Quick DSP preview for newly uploaded audio before job submission."""
    record = get_upload(db, upload_id, owner)
    if record.kind != "audio":
        raise HTTPException(status_code=422, detail="该文件不是音频类型")
    from services.audio_analysis import analyze_audio_file

    try:
        blueprint = analyze_audio_file(upload_abs_path(record), "")
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"音频解析失败：{exc}") from exc

    if blueprint.duration_sec > settings.MV_MAX_AUDIO_DURATION_SEC:
        raise HTTPException(
            status_code=422,
            detail=f"音频时长超过限制（{blueprint.duration_sec:.0f}s > {settings.MV_MAX_AUDIO_DURATION_SEC:.0f}s）",
        )
    return {
        "upload_id": record.id,
        "filename": record.filename,
        "duration_sec": blueprint.duration_sec,
        "sample_rate": blueprint.sample_rate,
        "bpm": blueprint.bpm,
        "waveform_peaks": blueprint.waveform_peaks,
        "sections": [sec.model_dump() for sec in blueprint.sections],
    }
