from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field

from .style import StyleProfileCreate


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
