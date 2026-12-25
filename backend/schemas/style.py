from __future__ import annotations

from datetime import datetime
import re
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator


HEX_COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")


class StylePalette(BaseModel):
    background: str = "#09090B"
    primary: str = "#8B5CF6"
    secondary: str = "#06B6D4"
    accent: str = "#F59E0B"
    text: str = "#F8FAFC"

    @field_validator("background", "primary", "secondary", "accent", "text")
    @classmethod
    def _validate_hex(cls, value: str) -> str:
        cleaned = value.strip()
        if not HEX_COLOR_RE.fullmatch(cleaned):
            raise ValueError(f"色值必须是标准 6 位十六进制颜色，例如 #8B5CF6（当前：{value}）")
        return cleaned.upper()


class StyleTypography(BaseModel):
    font_family: str = "Inter, Noto Sans SC, sans-serif"
    lyric_style: str = Field(
        default="",
        max_length=500,
        description="自由描述歌词排版与动效理念；留空则由 AI 根据歌曲故事与情绪完全自主推理",
    )
    title_weight: int = Field(default=800, ge=300, le=900)
    uppercase: bool = False


class StyleMotionConfig(BaseModel):
    beat_reactivity: float = Field(default=0.75, ge=0.0, le=1.0)
    camera_motion: float = Field(default=0.6, ge=0.0, le=1.0)
    visual_density: float = Field(default=0.65, ge=0.0, le=1.0)
    transition_style: str = Field(
        default="",
        max_length=500,
        description="自由描述镜头与转场语言；留空则由 AI 根据音乐结构完全自主推理",
    )
    shader_mood: str = Field(default="", max_length=500)
    spectrum_enabled: bool = True
    particles_enabled: bool = True


class StyleProfileCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=1000)
    visual_prompt: str = Field(min_length=3, max_length=4000)
    negative_prompt: str = Field(default="", max_length=1000)
    render_mode: Literal["pure_code", "hybrid_image"] = "hybrid_image"
    aspect_ratio: Literal["16:9", "9:16", "1:1"] = "16:9"
    fps: Literal[24, 30, 60] = 30
    palette: StylePalette = Field(default_factory=StylePalette)
    typography: StyleTypography = Field(default_factory=StyleTypography)
    motion_config: StyleMotionConfig = Field(default_factory=StyleMotionConfig)
    code_directives: str = Field(default="", max_length=4000)
    reference_image_ids: list[str] = Field(default_factory=list)
    is_favorite: bool = False


class StyleProfileUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = None
    visual_prompt: str | None = None
    negative_prompt: str | None = None
    render_mode: Literal["pure_code", "hybrid_image"] | None = None
    aspect_ratio: Literal["16:9", "9:16", "1:1"] | None = None
    fps: Literal[24, 30, 60] | None = None
    palette: StylePalette | None = None
    typography: StyleTypography | None = None
    motion_config: StyleMotionConfig | None = None
    code_directives: str | None = None
    reference_image_ids: list[str] | None = None
    is_favorite: bool | None = None


class StyleProfile(StyleProfileCreate):
    id: UUID
    created_at: datetime
    updated_at: datetime
