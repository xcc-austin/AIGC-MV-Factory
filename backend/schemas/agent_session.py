from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field

from .storyboard import TimelineSceneDraft
from .style import StylePalette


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
    thinking_steps: list[str] = Field(default_factory=list)
    requirements_checklist: list[RequirementCheckItem] = Field(default_factory=list)
    assistant_message: str
    phase: Literal["chatting", "interviewing", "awaiting_confirmation"] = "chatting"
    questions: list[AgentQuestion] = Field(default_factory=list)
    proposed_plan: ProposedMVPlan = Field(default_factory=ProposedMVPlan)
    memory_notes: list[str] = Field(default_factory=list)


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


class AgentSessionConfirmRequest(BaseModel):
    audio_upload_id: UUID | None = None
    lyrics_text: str | None = None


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
    active_run: dict[str, Any] | None = None
    skills_loaded: list[dict[str, Any]] = Field(default_factory=list)
    launched_job_id: UUID | None = None
    created_at: datetime
    updated_at: datetime
