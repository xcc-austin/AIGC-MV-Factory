from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field


class ImageModelCatalog(BaseModel):
    models: list[str] = Field(default_factory=list)


class ImageSessionCreate(BaseModel):
    title: str = Field(min_length=1, max_length=160)


class ImageSession(BaseModel):
    id: UUID
    title: str
    image_count: int = 0
    preview_image_id: UUID | None = None
    created_at: datetime
    updated_at: datetime


class ImageGenerationRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=4000)
    model: str = Field(default="gpt-image-2")
    size: str = Field(default="1536x1024")
    quality: Literal["low", "medium", "high", "auto"] = "medium"
    output_format: Literal["png", "jpeg", "webp"] = "png"
    retry_attempts: int = Field(default=1, ge=0, le=3)
    session_id: UUID | None = None


class ImageEditRequest(ImageGenerationRequest):
    source_image_id: UUID | None = None
    source_image_ids: list[UUID] = Field(default_factory=list)
    mask_image_id: UUID | None = None


class GeneratedImage(BaseModel):
    id: UUID
    operation: str
    prompt: str
    revised_prompt: str
    model: str
    size: str
    quality: str
    output_format: str
    content_url: str
    session_id: UUID | None = None
    source_image_id: UUID | None = None
    source_image_ids: list[UUID] = Field(default_factory=list)
    mask_image_id: UUID | None = None
    created_at: datetime
