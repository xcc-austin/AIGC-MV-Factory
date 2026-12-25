from __future__ import annotations

from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy.orm import Session

from models.style_profile import StyleProfileModel
from repositories.style_profile import StyleProfileRepository
from schemas.style import (
    StyleMotionConfig,
    StylePalette,
    StyleProfile,
    StyleProfileCreate,
    StyleProfileUpdate,
    StyleTypography,
)


def _to_public(record: StyleProfileModel) -> StyleProfile:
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
    records = StyleProfileRepository(db).list_by_owner(owner)
    return [_to_public(item) for item in records]


def get_style(db: Session, owner: str, style_id: str) -> StyleProfile:
    record = StyleProfileRepository(db).get_by_owner(style_id, owner)
    if record is None:
        raise HTTPException(status_code=404, detail="自定义风格不存在")
    return _to_public(record)


def create_style(db: Session, owner: str, payload: StyleProfileCreate) -> StyleProfile:
    record = StyleProfileModel(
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
    StyleProfileRepository(db).add(record)
    return _to_public(record)


def update_style(db: Session, owner: str, style_id: str, payload: StyleProfileUpdate) -> StyleProfile:
    repo = StyleProfileRepository(db)
    record = repo.get_by_owner(style_id, owner)
    if record is None:
        raise HTTPException(status_code=404, detail="自定义风格不存在")
    updates = payload.model_dump(exclude_unset=True)
    for field, value in updates.items():
        if field in {"palette", "typography", "motion_config"} and value is not None:
            setattr(record, field, value if isinstance(value, dict) else value.model_dump())
        elif isinstance(value, str):
            setattr(record, field, value.strip())
        else:
            setattr(record, field, value)
    repo.save(record)
    return _to_public(record)


def delete_style(db: Session, owner: str, style_id: str) -> None:
    repo = StyleProfileRepository(db)
    record = repo.get_by_owner(style_id, owner)
    if record is None:
        raise HTTPException(status_code=404, detail="自定义风格不存在")
    repo.delete(record)
