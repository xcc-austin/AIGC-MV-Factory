from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field


# ---------- Auth & Uploads ----------

class LoginRequest(BaseModel):
    username: str
    password: str


class AuthStatus(BaseModel):
    authenticated: bool
    username: str | None = None


class UploadReference(BaseModel):
    id: UUID
    filename: str
    media_type: str
    kind: str
    size_bytes: int
    content_url: str


# ---------- Reused Image Generation Studio ----------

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


# ---------- User-Defined Style Profiles ----------

class StylePalette(BaseModel):
    background: str = "#09090B"
    primary: str = "#8B5CF6"
    secondary: str = "#06B6D4"
    accent: str = "#F59E0B"
    text: str = "#F8FAFC"


class StyleTypography(BaseModel):
    font_family: str = "Inter, Noto Sans SC, sans-serif"
    lyric_style: Literal["kinetic", "minimal", "brutalist", "cinematic_sub", "neon_card"] = "kinetic"
    title_weight: int = Field(default=800, ge=300, le=900)
    uppercase: bool = False


class StyleMotionConfig(BaseModel):
    beat_reactivity: float = Field(default=0.75, ge=0.0, le=1.0)
    camera_motion: float = Field(default=0.6, ge=0.0, le=1.0)
    visual_density: float = Field(default=0.65, ge=0.0, le=1.0)
    transition_style: Literal["flash_cut", "crossfade", "glitch", "zoom_blur", "wipe"] = "zoom_blur"
    shader_mood: str = "aurora_grid"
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


# ---------- Audio Blueprint & Storyboard Contracts ----------

class LyricLine(BaseModel):
    start_sec: float
    end_sec: float
    text: str


class AudioSection(BaseModel):
    id: str
    label: str  # intro | verse | pre_chorus | chorus | bridge | outro
    start_sec: float
    end_sec: float
    avg_energy: float
    peak_energy: float


class AudioBlueprint(BaseModel):
    duration_sec: float
    sample_rate: int
    bpm: float
    beat_times: list[float] = Field(default_factory=list)
    downbeat_times: list[float] = Field(default_factory=list)
    energy_curve: list[float] = Field(default_factory=list)  # sampled every 0.1s (10 Hz)
    bass_curve: list[float] = Field(default_factory=list)
    high_curve: list[float] = Field(default_factory=list)
    waveform_peaks: list[float] = Field(default_factory=list)  # 160 bars for UI preview
    sections: list[AudioSection] = Field(default_factory=list)
    lyrics: list[LyricLine] = Field(default_factory=list)


class ScenePlan(BaseModel):
    scene_id: str
    section_label: str
    title: str
    start_sec: float
    end_sec: float
    visual_concept: str
    background_mode: Literal["shader_code", "particles_code", "geometric_code", "hybrid_ai_image"] = "shader_code"
    image_prompt: str = ""
    lyric_layout: Literal["center_hero", "kinetic_split", "bottom_cinema", "floating_orbit"] = "center_hero"
    camera_motion: Literal["pulse_zoom", "slow_pan", "orbit_drift", "beat_shake", "static_focus"] = "pulse_zoom"
    transition_in: Literal["flash_cut", "crossfade", "glitch", "zoom_blur", "wipe"] = "zoom_blur"
    accent_color: str = "#8B5CF6"


class MVStoryboard(BaseModel):
    concept_summary: str
    art_direction: str
    cover_image_prompt: str = ""
    scenes: list[ScenePlan] = Field(default_factory=list)


class GeneratedSceneCode(BaseModel):
    scene_id: str
    component_name: str
    tsx_code: str
    notes: str = ""


class VisualQAReport(BaseModel):
    passed: bool
    summary: str
    issues: list[str] = Field(default_factory=list)
    fix_instructions: str = ""


# ---------- MV Factory Jobs ----------

class MVJobCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    artist: str = Field(default="", max_length=160)
    audio_upload_id: UUID
    lyrics_text: str = Field(default="", max_length=20000)
    style_profile_id: UUID | None = None
    custom_style: StyleProfileCreate | None = None
    provider_name: str = Field(default="openai")
    model_name: str = Field(default="")


class MVJob(BaseModel):
    id: UUID
    title: str
    artist: str
    audio_upload_id: UUID
    audio_url: str
    lyrics_text: str
    style_profile_id: UUID | None = None
    style_snapshot: dict[str, Any] = Field(default_factory=dict)
    provider_name: str
    model_name: str
    status: str
    stage_progress: int
    current_message: str
    error_message: str = ""
    audio_blueprint: dict[str, Any] = Field(default_factory=dict)
    storyboard: dict[str, Any] = Field(default_factory=dict)
    generated_assets: list[dict[str, Any]] = Field(default_factory=list)
    generated_code_files: list[dict[str, Any]] = Field(default_factory=list)
    qa_report: dict[str, Any] = Field(default_factory=dict)
    output_video_url: str | None = None
    preview_still_urls: list[str] = Field(default_factory=list)
    stage_logs: list[dict[str, Any]] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class RenderCallbackPayload(BaseModel):
    job_id: str
    phase: Literal["still_qa", "final_render", "compile_error", "progress"]
    success: bool = True
    progress: int = 0
    message: str = ""
    still_paths: list[str] = Field(default_factory=list)
    output_video_path: str = ""
    error_detail: str = ""
