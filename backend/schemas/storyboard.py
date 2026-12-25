from __future__ import annotations

from pydantic import BaseModel, Field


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
    energy_curve: list[float] = Field(default_factory=list)
    bass_curve: list[float] = Field(default_factory=list)
    high_curve: list[float] = Field(default_factory=list)
    waveform_peaks: list[float] = Field(default_factory=list)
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
