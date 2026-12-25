from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, DateTime, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from .base import Base, utc_now


class MVJobModel(Base):
    """End-to-end MV generation job tracked across SQLite/PostgreSQL, Redis, and RabbitMQ."""

    __tablename__ = "mv_jobs"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    owner: Mapped[str] = mapped_column(String(120), index=True, nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    artist: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    audio_upload_id: Mapped[str] = mapped_column(String(64), nullable=False)
    lyrics_text: Mapped[str] = mapped_column(Text, default="", nullable=False)
    style_profile_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    style_snapshot: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    provider_name: Mapped[str] = mapped_column(String(64), default="openai", nullable=False)
    model_name: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    review_provider_name: Mapped[str] = mapped_column(String(64), default="openai", nullable=False)
    review_model_name: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    image_model_name: Mapped[str] = mapped_column(String(160), default="", nullable=False)

    status: Mapped[str] = mapped_column(String(32), default="queued", nullable=False)
    stage_progress: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    current_message: Mapped[str] = mapped_column(Text, default="等待队列调度", nullable=False)
    error_message: Mapped[str] = mapped_column(Text, default="", nullable=False)
    qa_attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    cancelled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    selected_skills: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)

    audio_blueprint: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    storyboard: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    generated_assets: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    generated_code_files: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    skills_used: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    qa_report: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    output_video_path: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    preview_still_paths: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    stage_logs: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)


MVJobRecord = MVJobModel
