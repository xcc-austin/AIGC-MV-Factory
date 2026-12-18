from __future__ import annotations

from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from domain.schemas import (
    StyleMotionConfig,
    StylePalette,
    StyleProfile,
    StyleProfileCreate,
    StyleProfileUpdate,
    StyleTypography,
)
from models.orm import StyleProfileRecord


def _to_public(record: StyleProfileRecord) -> StyleProfile:
    return StyleProfile(
        id=UUID(record.id),
        name=record.name,
        description=record.description,
        visual_prompt=record.visual_prompt,
        negative_prompt=record.negative_prompt,
        render_mode=record.render_mode,  # type: ignore[arg-type]
        aspect_ratio=record.aspect_ratio,  # type: ignore[arg-type]
        fps=record.fps,  # type: ignore[arg-type]
        palette=StylePalette.model_validate(record.palette or {}),
        typography=StyleTypography.model_validate(record.typography or {}),
        motion_config=StyleMotionConfig.model_validate(record.motion_config or {}),
        code_directives=record.code_directives,
        reference_image_ids=list(record.reference_image_ids or []),
        is_favorite=record.is_favorite,
        created_at=record.created_at,
        updated_at=record.updated_at,
    )


def list_styles(db: Session, owner: str) -> list[StyleProfile]:
    records = db.scalars(
        select(StyleProfileRecord)
        .where(StyleProfileRecord.owner == owner)
        .order_by(StyleProfileRecord.is_favorite.desc(), StyleProfileRecord.updated_at.desc())
    ).all()
    return [_to_public(item) for item in records]


def get_style(db: Session, owner: str, style_id: str) -> StyleProfile:
    record = db.get(StyleProfileRecord, style_id)
    if record is None or record.owner != owner:
        raise HTTPException(status_code=404, detail="自定义风格不存在")
    return _to_public(record)


def create_style(db: Session, owner: str, payload: StyleProfileCreate) -> StyleProfile:
    record = StyleProfileRecord(
        id=str(uuid4()),
        owner=owner,
        name=payload.name.strip(),
        description=payload.description.strip(),
        visual_prompt=payload.visual_prompt.strip(),
        negative_prompt=payload.negative_prompt.strip(),
        render_mode=payload.render_mode,
        aspect_ratio=payload.aspect_ratio,
        fps=payload.fps,
        palette=payload.palette.model_dump(),
        typography=payload.typography.model_dump(),
        motion_config=payload.motion_config.model_dump(),
        code_directives=payload.code_directives.strip(),
        reference_image_ids=payload.reference_image_ids,
        is_favorite=payload.is_favorite,
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return _to_public(record)


def update_style(db: Session, owner: str, style_id: str, payload: StyleProfileUpdate) -> StyleProfile:
    record = db.get(StyleProfileRecord, style_id)
    if record is None or record.owner != owner:
        raise HTTPException(status_code=404, detail="自定义风格不存在")
    updates = payload.model_dump(exclude_unset=True)
    for field, value in updates.items():
        if field in {"palette", "typography", "motion_config"} and value is not None:
            setattr(record, field, value if isinstance(value, dict) else value.model_dump())
        elif isinstance(value, str):
            setattr(record, field, value.strip())
        else:
            setattr(record, field, value)
    db.commit()
    db.refresh(record)
    return _to_public(record)


def delete_style(db: Session, owner: str, style_id: str) -> None:
    record = db.get(StyleProfileRecord, style_id)
    if record is None or record.owner != owner:
        raise HTTPException(status_code=404, detail="自定义风格不存在")
    db.delete(record)
    db.commit()
