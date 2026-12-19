from __future__ import annotations

from datetime import datetime
import re
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator


HEX_COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")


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


class TimelineKeyframe(BaseModel):
    time_sec: float = Field(ge=0.0, description="关键帧精确时间点（秒）")
    timecode: str = Field(default="", description="MM:SS.s 时间码，如 00:18.5")
    visual_moment: str = Field(description="该时间点画面定格、变化或情绪爆发的关键帧设计")
    lyric_cue: str = Field(default="", description="对应卡点的歌词或重拍线索")


class TimelineSceneDraft(BaseModel):
    scene_id: str = Field(default="scene_01")
    section_label: str = Field(default="", description="段落标签，如 Intro / Verse 1 / Chorus 1 / Bridge / Outro")
    title: str = Field(description="本幕标题")
    start_sec: float = Field(ge=0.0, description="精确起始时间（秒）")
    end_sec: float = Field(ge=0.0, description="精确结束时间（秒）")
    timecode_range: str = Field(default="", description="例如 00:00.0 - 00:18.5")
    lyric_range: str = Field(default="", description="本幕覆盖的关键歌词")
    visual_design: str = Field(description="本幕核心画面意象、构图与原创动效设计")
    keyframes: list[TimelineKeyframe] = Field(default_factory=list, description="本幕卡在精确时间点上的 1~3 个关键帧")
    transition_in: str = Field(default="", description="入场转场及精确时间卡点说明")
    transition_out: str = Field(default="", description="出场转场及精确时间卡点说明")
    camera_motion: str = Field(default="", description="本幕原创运镜节奏")
    lyric_design: str = Field(default="", description="本幕原创动态歌词排版与动效")


class ScenePlan(BaseModel):
    scene_id: str
    section_label: str
    title: str
    start_sec: float
    end_sec: float
    visual_concept: str
    background_mode: str = "procedural_custom"
    image_prompt: str = ""
    lyric_layout: str = ""
    camera_motion: str = ""
    transition_in: str = ""
    transition_out: str = ""
    keyframes: list[TimelineKeyframe] = Field(default_factory=list)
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
    reasoning_effort: Literal["low", "medium", "high", "xhigh"] = "high"
    review_provider_name: str = Field(default="openai")
    review_model_name: str = Field(default="")
    review_reasoning_effort: Literal["low", "medium", "high", "xhigh"] = "medium"
    image_model_name: str = Field(default="")
    selected_skills: list[str] = Field(default_factory=list)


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
    review_provider_name: str = "openai"
    review_model_name: str = ""
    image_model_name: str = ""
    selected_skills: list[str] = Field(default_factory=list)
    status: str
    stage_progress: int
    current_message: str
    error_message: str = ""
    qa_attempts: int = 0
    cancelled: bool = False
    audio_blueprint: dict[str, Any] = Field(default_factory=dict)
    storyboard: dict[str, Any] = Field(default_factory=dict)
    generated_assets: list[dict[str, Any]] = Field(default_factory=list)
    generated_code_files: list[dict[str, Any]] = Field(default_factory=list)
    skills_used: list[dict[str, Any]] = Field(default_factory=list)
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


# ---------- Interactive Multi-Turn Agent Chat & Confirmation ----------

class AgentQuestion(BaseModel):
    id: str
    question: str
    options: list[str] = Field(default_factory=list)
    allow_custom: bool = True


class RequirementCheckItem(BaseModel):
    id: str
    label: str
    status: Literal["pending", "in_progress", "done"] = "pending"
    detail: str = ""


class ProposedMVPlan(BaseModel):
    title: str = "Untitled MV"
    artist: str = ""
    duration_sec: float = Field(default=0.0, ge=0.0)
    song_confirmed: bool = False
    story_confirmed: bool = False
    song_version: str = ""
    song_genre: str = ""
    song_theme: str = ""
    song_story: str = ""
    chorus_hook: str = ""
    synced_lyrics_lrc: str = ""
    style_name: str = ""
    visual_prompt: str = ""
    render_mode: Literal["pure_code", "hybrid_image"] = "hybrid_image"
    aspect_ratio: Literal["16:9", "9:16", "1:1"] = "16:9"
    fps: Literal[24, 30, 60] = 30
    lyric_style: str = ""
    motion_style: str = ""
    palette: StylePalette = Field(default_factory=StylePalette)
    beat_reactivity: float = Field(default=0.78, ge=0.0, le=1.0)
    scenes_outline: list[str] = Field(default_factory=list)
    timeline_storyboard: list[TimelineSceneDraft] = Field(default_factory=list)


class AgentTurnOutput(BaseModel):
    thinking_steps: list[str] = Field(
        default_factory=list,
        description="本轮真实思考链（2~5条简短推理步骤，体现你如何结合上下文分析判断与规划调度）",
    )
    requirements_checklist: list[RequirementCheckItem] = Field(
        default_factory=list,
        description="可选：当进入 MV 方案筹备时记录当前对齐进度；普通闲聊可留空",
    )
    assistant_message: str = Field(description="自然、真诚、使用规范 Markdown 的主回复内容")
    phase: Literal["chatting", "interviewing", "awaiting_confirmation"] = Field(
        default="chatting",
        description="还在自然聊天、分析或确认问题时设为 chatting；只有你判断双方已聊清楚并已写好具体分镜待用户批准执行时，才设为 awaiting_confirmation",
    )
    questions: list[AgentQuestion] = Field(
        default_factory=list,
        description="可选：仅当有明确选择题可帮用户快速点选时附带；开放聊天或无需选项时留空",
    )
    proposed_plan: ProposedMVPlan = Field(
        default_factory=ProposedMVPlan,
        description="随对话自然演进的创作方案；未进入分镜阶段时 scenes_outline 保持为空",
    )
    memory_notes: list[str] = Field(
        default_factory=list,
        description="可选：用户流露出的值得跨会话长期记住的稳定审美/技术偏好（例如：偏好纯代码 16bit 像素风、偏好 16:9 横屏）",
    )


class AgentSessionCreate(BaseModel):
    prompt: str = Field(min_length=1, max_length=6000)
    selected_skills: list[str] = Field(default_factory=list)
    audio_upload_id: UUID | None = None
    lyrics_text: str = Field(default="", max_length=20000)
    aspect_ratio: Literal["16:9", "9:16", "1:1"] = "16:9"
    render_mode: Literal["pure_code", "hybrid_image"] = "hybrid_image"
    provider_name: str = Field(default="openai")
    model_name: str = Field(default="")
    reasoning_effort: Literal["low", "medium", "high", "xhigh"] = "high"
    review_provider_name: str = Field(default="openai")
    review_model_name: str = Field(default="")
    image_model_name: str = Field(default="")


class AgentMessageCreate(BaseModel):
    content: str = Field(min_length=1, max_length=6000)
    selected_skills: list[str] | None = None
    audio_upload_id: UUID | None = None
    lyrics_text: str | None = None
    provider_name: str | None = None
    model_name: str | None = None
    reasoning_effort: Literal["low", "medium", "high", "xhigh"] | None = None


class AgentSession(BaseModel):
    id: UUID
    title: str
    phase: str
    audio_upload_id: UUID | None = None
    lyrics_text: str = ""
    selected_skills: list[str] = Field(default_factory=list)
    provider_name: str
    model_name: str
    review_provider_name: str = "openai"
    review_model_name: str = ""
    image_model_name: str = ""
    messages: list[dict[str, Any]] = Field(default_factory=list)
    pending_questions: list[dict[str, Any]] = Field(default_factory=list)
    proposed_plan: dict[str, Any] = Field(default_factory=dict)
    context_meta: dict[str, Any] = Field(default_factory=dict)
    skills_loaded: list[dict[str, Any]] = Field(default_factory=list)
    launched_job_id: UUID | None = None
    created_at: datetime
    updated_at: datetime
