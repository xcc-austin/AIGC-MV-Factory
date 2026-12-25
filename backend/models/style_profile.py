from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, DateTime, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from .base import Base, utc_now


class StyleProfileModel(Base):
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
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)


StyleProfileRecord = StyleProfileModel
