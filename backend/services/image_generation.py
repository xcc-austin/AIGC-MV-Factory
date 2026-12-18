from __future__ import annotations

from datetime import datetime, timezone
import logging
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from config.settings import ROOT_DIR, settings
from domain.schemas import (
    GeneratedImage,
    ImageEditRequest,
    ImageGenerationRequest,
    ImageSession,
    ImageSessionCreate,
)
from infrastructure.providers.openai_image import ImageGenerationInput, OpenAIImageProvider
from models.orm import GeneratedImageRecord, ImageSessionItemRecord, ImageSessionRecord
from services.uploads import get_upload


logger = logging.getLogger("mvfactory.image")


def _public_image_error(error: Exception) -> str:
    internal = f"{type(error).__name__}: {error}".lower()
    if any(marker in internal for marker in ("timeout", "timed out", "连接失败", "connection")):
        return "图片服务暂时没有响应，请稍后重试。"
    if any(marker in internal for marker in ("model_not_found", "model not found", "模型不存在")):
        return "当前图片模型不可用，请更换模型或检查配置。"
    if any(marker in internal for marker in ("content policy", "safety", "内容检查", "moderation")):
        return "图片请求未通过内容审核，请调整提示词后重试。"
    return f"图片生成失败：{error}"


def configured_image_provider() -> OpenAIImageProvider:
    if not settings.GPT_IMAGE_API_KEY or not settings.GPT_IMAGE_BASE_URL:
        raise HTTPException(status_code=503, detail="图像生成服务尚未配置（请检查 .env 中的 GPT_IMAGE_*）")
    return OpenAIImageProvider(api_key=settings.GPT_IMAGE_API_KEY, base_url=settings.GPT_IMAGE_BASE_URL)


def is_image_provider_configured() -> bool:
    return bool(settings.GPT_IMAGE_API_KEY and settings.GPT_IMAGE_BASE_URL)


def list_available_image_models() -> list[str]:
    configured = [item.strip() for item in settings.GPT_IMAGE_MODELS.split(",") if item.strip()]
    if settings.GPT_IMAGE_MODEL and settings.GPT_IMAGE_MODEL not in configured:
        configured.insert(0, settings.GPT_IMAGE_MODEL)
    if is_image_provider_configured():
        try:
            remote = configured_image_provider().list_models()
            for model in remote:
                if model not in configured:
                    configured.append(model)
        except Exception:
            pass
    return configured


def list_generated_images(db: Session, owner: str) -> list[GeneratedImage]:
    records = db.scalars(
        select(GeneratedImageRecord)
        .where(GeneratedImageRecord.owner == owner)
        .order_by(GeneratedImageRecord.created_at.desc())
    ).all()
    session_ids = _session_ids_by_image(db, [record.id for record in records])
    return [_public_image(record, session_ids.get(record.id)) for record in records]


def list_image_sessions(db: Session, owner: str) -> list[ImageSession]:
    records = db.scalars(
        select(ImageSessionRecord)
        .where(ImageSessionRecord.owner == owner)
        .order_by(ImageSessionRecord.updated_at.desc())
    ).all()
    items = (
        db.scalars(
            select(ImageSessionItemRecord).where(
                ImageSessionItemRecord.session_id.in_([record.id for record in records])
            )
        ).all()
        if records
        else []
    )
    grouped: dict[str, list[ImageSessionItemRecord]] = {record.id: [] for record in records}
    for item in items:
        grouped.setdefault(item.session_id, []).append(item)
    return [
        ImageSession(
            id=UUID(record.id),
            title=record.title,
            image_count=len(grouped[record.id]),
            preview_image_id=UUID(grouped[record.id][0].image_id) if grouped[record.id] else None,
            created_at=record.created_at,
            updated_at=record.updated_at,
        )
        for record in records
    ]


def create_image_session(db: Session, owner: str, payload: ImageSessionCreate) -> ImageSession:
    record = ImageSessionRecord(id=str(uuid4()), owner=owner, title=payload.title.strip())
    db.add(record)
    db.commit()
    db.refresh(record)
    return ImageSession(
        id=UUID(record.id),
        title=record.title,
        image_count=0,
        created_at=record.created_at,
        updated_at=record.updated_at,
    )


def list_session_images(db: Session, owner: str, session_id: str) -> list[GeneratedImage]:
    _get_session(db, owner, session_id)
    records = db.scalars(
        select(GeneratedImageRecord)
        .join(ImageSessionItemRecord, ImageSessionItemRecord.image_id == GeneratedImageRecord.id)
        .where(ImageSessionItemRecord.session_id == session_id)
        .order_by(GeneratedImageRecord.created_at.desc())
    ).all()
    return [_public_image(record, session_id) for record in records]


def delete_image_session(db: Session, owner: str, session_id: str) -> None:
    session = _get_session(db, owner, session_id)
    items = db.scalars(select(ImageSessionItemRecord).where(ImageSessionItemRecord.session_id == session.id)).all()
    image_ids = [item.image_id for item in items]
    if image_ids:
        records = db.scalars(select(GeneratedImageRecord).where(GeneratedImageRecord.id.in_(image_ids))).all()
        for record in records:
            target = ROOT_DIR / record.stored_path
            if target.is_file():
                target.unlink(missing_ok=True)
        db.execute(delete(ImageSessionItemRecord).where(ImageSessionItemRecord.session_id == session.id))
        db.execute(delete(GeneratedImageRecord).where(GeneratedImageRecord.id.in_(image_ids)))
    db.delete(session)
    db.commit()


def generate_image(db: Session, owner: str, payload: ImageGenerationRequest) -> GeneratedImage:
    provider = configured_image_provider()
    try:
        output = provider.generate(
            ImageGenerationInput(
                prompt=payload.prompt,
                model=payload.model or settings.GPT_IMAGE_MODEL,
                size=payload.size,
                quality=payload.quality,
                output_format=payload.output_format,
                retry_attempts=payload.retry_attempts,
            )
        )
    except Exception as exc:
        logger.exception("image_generation_failed")
        raise HTTPException(status_code=502, detail=_public_image_error(exc)) from exc
    return _persist_image(db, owner, payload, output.image_bytes, output.revised_prompt, operation="generate")


def edit_image(db: Session, owner: str, payload: ImageEditRequest) -> GeneratedImage:
    provider = configured_image_provider()
    source_ids = [str(item) for item in payload.source_image_ids]
    if payload.source_image_id and str(payload.source_image_id) not in source_ids:
        source_ids.insert(0, str(payload.source_image_id))
    if not source_ids:
        raise HTTPException(status_code=422, detail="图生图 / 多图生图至少需要选择 1 张参考图")
    if len(source_ids) > 6:
        raise HTTPException(status_code=422, detail="多图融合最多支持同时传入 6 张参考图")
    source_paths = [_resolve_image_or_upload_path(db, owner, item_id) for item_id in source_ids]
    mask_path = _resolve_image_or_upload_path(db, owner, str(payload.mask_image_id)) if payload.mask_image_id else None
    try:
        output = provider.edit(
            ImageGenerationInput(
                prompt=payload.prompt,
                model=payload.model or settings.GPT_IMAGE_MODEL,
                size=payload.size,
                quality=payload.quality,
                output_format=payload.output_format,
                retry_attempts=payload.retry_attempts,
            ),
            source_paths=source_paths,
            mask_path=mask_path,
        )
    except Exception as exc:
        logger.exception("image_edit_failed")
        raise HTTPException(status_code=502, detail=_public_image_error(exc)) from exc
    return _persist_image(
        db,
        owner,
        payload,
        output.image_bytes,
        output.revised_prompt,
        operation="edit",
        source_image_id=source_ids[0] if source_ids else None,
        source_image_ids=source_ids,
        mask_image_id=str(payload.mask_image_id) if payload.mask_image_id else None,
    )


def generate_mv_asset_image(
    db: Session,
    owner: str,
    *,
    prompt: str,
    aspect_ratio: str = "16:9",
    session_title: str = "MV Factory 素材",
    image_model: str = "",
) -> GeneratedImage | None:
    """Reusable hook called by the MV Factory hybrid pipeline to generate scene backdrop/cover assets."""
    if not is_image_provider_configured() or settings.APP_ENV == "test":
        return None
    size_map = {"16:9": "1536x1024", "9:16": "1024x1536", "1:1": "1024x1024"}
    session = db.scalars(
        select(ImageSessionRecord).where(ImageSessionRecord.owner == owner, ImageSessionRecord.title == session_title)
    ).first()
    if session is None:
        session = ImageSessionRecord(id=str(uuid4()), owner=owner, title=session_title)
        db.add(session)
        db.commit()
    request = ImageGenerationRequest(
        prompt=prompt,
        model=image_model.strip() or settings.GPT_IMAGE_MODEL,
        size=size_map.get(aspect_ratio, "1536x1024"),
        quality="medium",
        output_format="png",
        retry_attempts=1,
        session_id=UUID(session.id),
    )
    return generate_image(db, owner, request)


def get_generated_image(db: Session, owner: str | None, image_id: str) -> GeneratedImageRecord:
    record = db.get(GeneratedImageRecord, image_id)
    if record is None or (owner is not None and record.owner != owner):
        raise HTTPException(status_code=404, detail="图片不存在")
    return record


def image_path(record: GeneratedImageRecord) -> Path:
    path = (ROOT_DIR / record.stored_path).resolve()
    if not path.is_file():
        raise HTTPException(status_code=404, detail="图片文件不存在")
    return path


def _resolve_image_or_upload_path(db: Session, owner: str, item_id: str) -> Path:
    generated = db.get(GeneratedImageRecord, item_id)
    if generated is not None and generated.owner == owner:
        return image_path(generated)
    upload = get_upload(db, item_id, owner)
    return (ROOT_DIR / upload.stored_path).resolve()


def _persist_image(
    db: Session,
    owner: str,
    payload: ImageGenerationRequest,
    image_bytes: bytes,
    revised_prompt: str,
    *,
    operation: str,
    source_image_id: str | None = None,
    source_image_ids: list[str] | None = None,
    mask_image_id: str | None = None,
) -> GeneratedImage:
    image_id = str(uuid4())
    extension = "jpg" if payload.output_format == "jpeg" else payload.output_format
    stored_path = Path("workspace") / "images" / f"{image_id}.{extension}"
    target = ROOT_DIR / stored_path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(image_bytes)
    session = _resolve_session(db, owner, payload)
    record = GeneratedImageRecord(
        id=image_id,
        owner=owner,
        operation=operation,
        prompt=payload.prompt,
        revised_prompt=revised_prompt,
        model=payload.model,
        size=payload.size,
        quality=payload.quality,
        output_format=payload.output_format,
        stored_path=str(stored_path),
        source_image_id=source_image_id,
        source_image_ids=source_image_ids or ([source_image_id] if source_image_id else []),
        mask_image_id=mask_image_id,
    )
    db.add(record)
    db.add(ImageSessionItemRecord(id=str(uuid4()), session_id=session.id, image_id=record.id))
    session.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(record)
    return _public_image(record, session.id)


def _public_image(record: GeneratedImageRecord, session_id: str | None = None) -> GeneratedImage:
    return GeneratedImage(
        id=UUID(record.id),
        operation=record.operation,
        prompt=record.prompt,
        revised_prompt=record.revised_prompt,
        model=record.model,
        size=record.size,
        quality=record.quality,
        output_format=record.output_format,
        content_url=f"/api/images/{record.id}/content",
        session_id=UUID(session_id) if session_id else None,
        source_image_id=UUID(record.source_image_id) if record.source_image_id else None,
        source_image_ids=[UUID(value) for value in (record.source_image_ids or [])],
        mask_image_id=UUID(record.mask_image_id) if record.mask_image_id else None,
        created_at=record.created_at,
    )


def _resolve_session(db: Session, owner: str, payload: ImageGenerationRequest) -> ImageSessionRecord:
    if payload.session_id is not None:
        return _get_session(db, owner, str(payload.session_id))
    prompt = " ".join(payload.prompt.split())
    title = prompt[:28] + ("..." if len(prompt) > 28 else "")
    record = ImageSessionRecord(id=str(uuid4()), owner=owner, title=title or "未命名图像会话")
    db.add(record)
    db.flush()
    return record


def _get_session(db: Session, owner: str, session_id: str) -> ImageSessionRecord:
    record = db.get(ImageSessionRecord, session_id)
    if record is None or record.owner != owner:
        raise HTTPException(status_code=404, detail="图像会话不存在")
    return record


def _session_ids_by_image(db: Session, image_ids: list[str]) -> dict[str, str]:
    if not image_ids:
        return {}
    rows = db.scalars(select(ImageSessionItemRecord).where(ImageSessionItemRecord.image_id.in_(image_ids))).all()
    return {row.image_id: row.session_id for row in rows}
