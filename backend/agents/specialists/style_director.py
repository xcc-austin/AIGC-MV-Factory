from __future__ import annotations

import json
import logging
from dataclasses import dataclass, field
from typing import Any

from langchain.agents import create_agent
from langchain.agents.structured_output import ToolStrategy
from langchain_core.messages import HumanMessage
from langchain_core.tools import tool
from langgraph.prebuilt import ToolRuntime

from agents.orchestrator.tools import lookup_song_database, web_search_live
from agents.runtime import build_specialist_middleware
from config.settings import settings
from domain.schemas import AudioBlueprint, MVStoryboard, ScenePlan
from infrastructure.providers.registry import provider_service
from skills.registry import skill_registry


logger = logging.getLogger("mvfactory.agent.director")

SYSTEM_PROMPT = """你是一位顶级的音乐视频（MV）AI 视觉导演 Agent，擅长根据歌曲真实故事、歌词意象与声学能量起伏，从零设计原创的程序化视觉（Remotion + React + SVG/Canvas/CSS/Shader）或混合 AI 视觉 MV。

禁止套用任何预设固定模板！你可以使用以下工具辅助导演决策：
- `lookup_song_info`：如果对歌曲原唱、歌词或背景故事不够了解，先查证。
- `inspect_audio_section_metrics`：查看任意音频段落精确的低频/高频峰值、节拍密度与该段歌词。
- `read_director_skill`：按需查阅 `.md` 导演与排版技能文档。

最终输出严格符合 `MVStoryboard` 的逐幕原创分镜：
- 每个 Scene 必须精确卡死在音频时间轴上（`start_sec` / `end_sec` 连续覆盖全曲、无缝衔接），**每一幕必须输出精确卡点的 `keyframes`（具体 `time_sec`、`timecode`、`visual_moment`、`lyric_cue`）以及精确的入场/出场转场 `transition_in` / `transition_out`**。
- 若 `user_custom_style.code_directives` 中包含创作者已经确认的时间轴分镜与关键帧，优先严格保留并按真实音频时长对齐。
- `background_mode`、`lyric_layout`、`camera_motion`、`transition_in`、`transition_out` 全部用具体、有画面感的原创设计语言描述（拒绝千篇一律的模板词）。
- 如果为 `pure_code` 模式，所有 Scene 的 `image_prompt` 必须留空；如果为 `hybrid_image` 模式，仅在最需要画面张力的段落填写高质量英文 `image_prompt`。
- 严格遵守用户色板（palette）与负面排除词（negative_prompt）。
"""


@dataclass
class StyleDirectorContext:
    title: str
    artist: str
    style: dict[str, Any]
    blueprint: AudioBlueprint
    skills_used: list[dict[str, str]] = field(default_factory=list)


@tool("lookup_song_info")
def director_lookup_song_tool(query: str) -> str:
    """检索真实曲库与歌词库，验证歌曲原唱、歌词与创作故事。"""
    return str(lookup_song_database(query)["raw"])


@tool("inspect_audio_section_metrics")
def inspect_audio_section_metrics_tool(
    section_index: int,
    runtime: ToolRuntime[StyleDirectorContext],
) -> str:
    """查询指定音频段落（0-based 索引）的精确能量曲线、低频/高频峰值、节拍数以及该时间窗内的歌词。"""
    bp = runtime.context.blueprint
    if section_index < 0 or section_index >= len(bp.sections):
        return json.dumps({"error": f"section_index 超出范围，有效范围 0..{max(0, len(bp.sections) - 1)}"}, ensure_ascii=False)
    sec = bp.sections[section_index]
    start_i = max(0, int(sec.start_sec * 10))
    end_i = min(len(bp.energy_curve), max(start_i + 1, int(sec.end_sec * 10)))
    bass_slice = bp.bass_curve[start_i:end_i] or [sec.avg_energy]
    high_slice = bp.high_curve[start_i:end_i] or [sec.avg_energy * 0.6]
    beats_in_sec = [b for b in bp.beat_times if sec.start_sec <= b <= sec.end_sec]
    lyrics_in_sec = [
        {"start_sec": l.start_sec, "end_sec": l.end_sec, "text": l.text}
        for l in bp.lyrics
        if l.end_sec >= sec.start_sec and l.start_sec <= sec.end_sec
    ]
    return json.dumps(
        {
            "section_index": section_index,
            "label": sec.label,
            "start_sec": sec.start_sec,
            "end_sec": sec.end_sec,
            "duration_sec": round(sec.end_sec - sec.start_sec, 2),
            "avg_energy": round(sec.avg_energy, 3),
            "peak_energy": round(sec.peak_energy, 3),
            "bass_peak": round(max(bass_slice), 3),
            "high_peak": round(max(high_slice), 3),
            "beat_count": len(beats_in_sec),
            "lyrics": lyrics_in_sec[:16],
        },
        ensure_ascii=False,
    )


@tool("read_director_skill")
def read_director_skill_tool(
    skill_name: str,
    runtime: ToolRuntime[StyleDirectorContext],
) -> str:
    """按需读取指定 Markdown (.md) 创作技能全文。"""
    entry = skill_registry.get(skill_name)
    if entry is None or not entry.enabled or entry.hidden:
        return f"未找到已启用技能 {skill_name}"
    if not any(item["skill"] == entry.name for item in runtime.context.skills_used):
        runtime.context.skills_used.append(
            {
                "agent": "style_director_agent",
                "skill": entry.name,
                "version": entry.version,
                "hash": entry.content_hash,
                "reason": "langchain_tool_read",
            }
        )
    return f"# Skill: /{entry.name}\n\n{entry.body}"


@tool("web_search")
def director_web_search_tool(query: str) -> str:
    """实时联网搜索歌曲曲风、编曲节奏、原唱美学或 MV 导演参考。"""
    return str(web_search_live(query, max_results=5)["raw"])


DIRECTOR_TOOLS = [
    director_lookup_song_tool,
    director_web_search_tool,
    inspect_audio_section_metrics_tool,
    read_director_skill_tool,
]


def _deterministic_storyboard(
    title: str,
    artist: str,
    style: dict[str, Any],
    blueprint: AudioBlueprint,
) -> MVStoryboard:
    palette = style.get("palette") or {}
    motion = style.get("motion_config") or {}
    render_mode = style.get("render_mode", "hybrid_image")
    visual_prompt = style.get("visual_prompt", "Modern minimalist audio-reactive visual art")
    primary = palette.get("primary", "#8B5CF6")
    secondary = palette.get("secondary", "#06B6D4")
    accent = palette.get("accent", "#F59E0B")
    transition = motion.get("transition_style") or "自然光影溶入"

    scenes: list[ScenePlan] = []
    for idx, section in enumerate(blueprint.sections):
        use_image = render_mode == "hybrid_image" and section.label in {"intro", "chorus"}
        bg_mode = "hybrid_ai_image" if use_image else f"原创声学视觉层（{section.label}）"
        img_prompt = (
            f"Cinematic music video backdrop for '{title}', {visual_prompt}, "
            f"section mood: {section.label}, rich atmospheric lighting, color accents {primary} and {secondary}, "
            f"no text, no watermark, ultra clean editorial art direction"
            if use_image
            else ""
        )
        scene_accent = accent if section.label == "chorus" else (secondary if idx % 2 else primary)
        scenes.append(
            ScenePlan(
                scene_id=f"scene_{idx + 1:02d}",
                section_label=section.label,
                title=f"{section.label.upper()} — {title}",
                start_sec=section.start_sec,
                end_sec=section.end_sec,
                visual_concept=f"{visual_prompt}（段落：{section.label}，能量 {section.avg_energy:.2f}，BPM {blueprint.bpm}）",
                background_mode=bg_mode,
                image_prompt=img_prompt,
                lyric_layout=str((style.get("typography") or {}).get("lyric_style") or "随节拍自然呼吸居中排版"),
                camera_motion=f"贴合 {section.label} 段落能量的原创镜头运动",
                transition_in=transition if idx > 0 else "柔和渐显入画",
                accent_color=scene_accent,
            )
        )

    return MVStoryboard(
        concept_summary=f"为《{title}》({artist or '独立音乐人'}) 定制的 {style.get('name', '原创')} 音画同步 MV 分镜，BPM {blueprint.bpm}，共 {len(scenes)} 个核心视听段落。",
        art_direction=f"{visual_prompt} | 渲染模式: {render_mode} | 主色: {primary} / {secondary} / {accent}",
        cover_image_prompt=(
            f"Album cover artwork for '{title}', {visual_prompt}, bold composition, {primary} and {secondary} glow, no text"
            if render_mode == "hybrid_image"
            else ""
        ),
        scenes=scenes,
    )


def build_style_director_agent(chat_model: Any, *, system_prompt: str):
    """Build the Style Director specialist using LangChain 1.2 `create_agent` + `ToolStrategy`."""
    return create_agent(
        model=chat_model,
        tools=DIRECTOR_TOOLS,
        system_prompt=system_prompt,
        context_schema=StyleDirectorContext,
        response_format=ToolStrategy(MVStoryboard),
        middleware=build_specialist_middleware(run_limit=12, max_tool_retries=2),
        name="style_director_agent",
    )


def run_style_director(
    *,
    title: str,
    artist: str,
    style: dict[str, Any],
    blueprint: AudioBlueprint,
    provider_name: str = "openai",
    model_name: str = "",
    selected_skills: list[str] | None = None,
) -> tuple[MVStoryboard, list[dict[str, str]]]:
    """Run the LangChain 1.2 `create_agent` Style Director (with offline deterministic test fallback)."""
    explicit_skills = ["kinetic-typography"]
    if style.get("render_mode") == "hybrid_image":
        explicit_skills.append("hybrid-ai-visual")
    skill_block, skills_used = skill_registry.load_skills_for_agent(
        agent_role="style_director",
        categories={"direction"},
        explicit_names=explicit_skills,
        user_invoked_skills=selected_skills,
    )

    can_call_provider = (
        settings.APP_ENV != "test"
        and settings.AGENT_RUNTIME == "provider"
        and bool(provider_service.status().get(provider_name, {}).get("configured"))
    )
    if not can_call_provider:
        logger.info("director_using_deterministic_mode title=%s skills=%s", title, [s["skill"] for s in skills_used])
        return _deterministic_storyboard(title, artist, style, blueprint), skills_used

    try:
        resolved_provider, resolved_model = provider_service.resolve_model(provider_name, model_name or None)
        chat_model = provider_service.chat_model(resolved_provider, resolved_model)
        director_agent = build_style_director_agent(
            chat_model,
            system_prompt=f"{SYSTEM_PROMPT}\n\n{skill_block}",
        )
        ctx = StyleDirectorContext(
            title=title,
            artist=artist,
            style=style,
            blueprint=blueprint,
            skills_used=list(skills_used),
        )
        user_payload = {
            "song": {"title": title, "artist": artist},
            "user_custom_style": style,
            "audio_summary": {
                "duration_sec": blueprint.duration_sec,
                "bpm": blueprint.bpm,
                "sections": [sec.model_dump() for sec in blueprint.sections],
                "lyrics_preview": [line.model_dump() for line in blueprint.lyrics[:24]],
            },
        }
        res = director_agent.invoke(
            {"messages": [HumanMessage(content=json.dumps(user_payload, ensure_ascii=False))]},
            context=ctx,
        )
        storyboard = res.get("structured_response")
        if isinstance(storyboard, MVStoryboard) and storyboard.scenes:
            logger.info("director_agent_completed skills_used=%s", [item["skill"] for item in ctx.skills_used])
            return storyboard, ctx.skills_used
    except Exception as exc:
        logger.warning("director_agent_failed_falling_back err=%s", exc)

    return _deterministic_storyboard(title, artist, style, blueprint), skills_used
