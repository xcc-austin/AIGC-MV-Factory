from __future__ import annotations

from datetime import datetime

from sqlalchemy import DateTime, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from .base import Base, utc_now


class AgentSessionModel(Base):
    """Multi-turn conversational MV Director session."""

    __tablename__ = "agent_sessions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    owner: Mapped[str] = mapped_column(String(120), index=True, nullable=False)
    title: Mapped[str] = mapped_column(String(200), default="新 MV 创意会话", nullable=False)
    phase: Mapped[str] = mapped_column(String(32), default="chatting", nullable=False)
    audio_upload_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    lyrics_text: Mapped[str] = mapped_column(Text, default="", nullable=False)
    selected_skills: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    provider_name: Mapped[str] = mapped_column(String(64), default="openai", nullable=False)
    model_name: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    review_provider_name: Mapped[str] = mapped_column(String(64), default="openai", nullable=False)
    review_model_name: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    image_model_name: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    messages: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    pending_questions: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    proposed_plan: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    skills_loaded: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    launched_job_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)


AgentSessionRecord = AgentSessionModel
