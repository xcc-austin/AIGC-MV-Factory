from __future__ import annotations

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from .base import Base, utc_now


class ImageSessionModel(Base):
    __tablename__ = "image_sessions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    owner: Mapped[str] = mapped_column(String(120), index=True, nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)


class GeneratedImageModel(Base):
    __tablename__ = "generated_images"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    owner: Mapped[str] = mapped_column(String(120), index=True, nullable=False)
    operation: Mapped[str] = mapped_column(String(32), default="generate", nullable=False)
    prompt: Mapped[str] = mapped_column(Text, nullable=False)
    revised_prompt: Mapped[str] = mapped_column(Text, default="", nullable=False)
    model: Mapped[str] = mapped_column(String(120), nullable=False)
    size: Mapped[str] = mapped_column(String(32), nullable=False)
    quality: Mapped[str] = mapped_column(String(32), nullable=False)
    output_format: Mapped[str] = mapped_column(String(16), nullable=False)
    stored_path: Mapped[str] = mapped_column(String(500), nullable=False)
    source_image_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source_image_ids: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    mask_image_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class ImageSessionItemModel(Base):
    __tablename__ = "image_session_items"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    session_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("image_sessions.id", ondelete="CASCADE"),
        index=True,
    )
    image_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("generated_images.id", ondelete="CASCADE"),
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


ImageSessionRecord = ImageSessionModel
GeneratedImageRecord = GeneratedImageModel
ImageSessionItemRecord = ImageSessionItemModel
