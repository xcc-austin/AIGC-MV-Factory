from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Generator

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, JSON, String, Text, create_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker

from config.settings import ROOT_DIR, settings


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _normalize_db_url(raw_url: str) -> str:
    if raw_url.startswith("sqlite:///./"):
        rel = raw_url.removeprefix("sqlite:///./")
        abs_path = (ROOT_DIR / rel).resolve()
        abs_path.parent.mkdir(parents=True, exist_ok=True)
        return f"sqlite:///{abs_path}"
    return raw_url


DB_URL = _normalize_db_url(settings.DATABASE_URL)
connect_args = {"check_same_thread": False} if DB_URL.startswith("sqlite") else {}
engine = create_engine(DB_URL, future=True, pool_pre_ping=True, connect_args=connect_args)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


class SessionRecord(Base):
    __tablename__ = "auth_sessions"

    id: Mapped[str] = mapped_column(String(128), primary_key=True)
    username: Mapped[str] = mapped_column(String(120), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utc_now)


class UploadRecord(Base):
    __tablename__ = "uploads"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    owner: Mapped[str] = mapped_column(String(120), index=True, nullable=False)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    media_type: Mapped[str] = mapped_column(String(120), nullable=False)
    kind: Mapped[str] = mapped_column(String(32), nullable=False)  # audio | image | lyrics | text
    stored_path: Mapped[str] = mapped_column(String(500), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    text_content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utc_now)


class ImageSessionRecord(Base):
    __tablename__ = "image_sessions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    owner: Mapped[str] = mapped_column(String(120), index=True, nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utc_now, onupdate=_utc_now)


class GeneratedImageRecord(Base):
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
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utc_now)


class ImageSessionItemRecord(Base):
    __tablename__ = "image_session_items"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    session_id: Mapped[str] = mapped_column(String(64), ForeignKey("image_sessions.id", ondelete="CASCADE"), index=True)
    image_id: Mapped[str] = mapped_column(String(64), ForeignKey("generated_images.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utc_now)


class StyleProfileRecord(Base):
    """Completely user-defined MV visual style specification."""

    __tablename__ = "style_profiles"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    owner: Mapped[str] = mapped_column(String(120), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    visual_prompt: Mapped[str] = mapped_column(Text, nullable=False)
    negative_prompt: Mapped[str] = mapped_column(Text, default="", nullable=False)
    render_mode: Mapped[str] = mapped_column(String(32), default="hybrid_image", nullable=False)  # pure_code | hybrid_image
    aspect_ratio: Mapped[str] = mapped_column(String(16), default="16:9", nullable=False)  # 16:9 | 9:16 | 1:1
    fps: Mapped[int] = mapped_column(Integer, default=30, nullable=False)
    palette: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    typography: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    motion_config: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    code_directives: Mapped[str] = mapped_column(Text, default="", nullable=False)
    reference_image_ids: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    is_favorite: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utc_now, onupdate=_utc_now)


class MVJobRecord(Base):
    """End-to-end MV generation job tracked across PostgreSQL, Redis, and RabbitMQ."""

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

    status: Mapped[str] = mapped_column(String(32), default="queued", nullable=False)
    # queued | analyzing_audio | directing | generating_images | coding_scenes | qa_verifying | rendering | completed | failed
    stage_progress: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    current_message: Mapped[str] = mapped_column(Text, default="等待队列调度", nullable=False)
    error_message: Mapped[str] = mapped_column(Text, default="", nullable=False)

    audio_blueprint: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    storyboard: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    generated_assets: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    generated_code_files: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    qa_report: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    output_video_path: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    preview_still_paths: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    stage_logs: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utc_now, onupdate=_utc_now)


def init_db() -> None:
    Base.metadata.create_all(bind=engine)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
