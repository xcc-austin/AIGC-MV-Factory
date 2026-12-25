from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, DateTime, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from .base import Base, utc_now


class UserProviderModel(Base):
    """Per-user AI vendor & third-party relay provider configuration (isolated by owner)."""

    __tablename__ = "user_providers"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    owner: Mapped[str] = mapped_column(String(120), index=True, nullable=False)
    provider_key: Mapped[str] = mapped_column(String(80), index=True, nullable=False)
    vendor: Mapped[str] = mapped_column(String(64), default="custom", nullable=False)
    display_name: Mapped[str] = mapped_column(String(120), nullable=False)
    protocol: Mapped[str] = mapped_column(String(32), default="openai_compatible", nullable=False)
    capability: Mapped[str] = mapped_column(String(32), default="llm", nullable=False)
    base_url: Mapped[str] = mapped_column(String(500), nullable=False)
    api_key_secret: Mapped[str] = mapped_column(Text, default="", nullable=False)
    default_model: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    models: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_test_status: Mapped[str] = mapped_column(String(32), default="untested", nullable=False)
    last_test_message: Mapped[str] = mapped_column(Text, default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)


UserProviderRecord = UserProviderModel
