from __future__ import annotations

import json
import logging
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage

from config.settings import settings
from domain.schemas import AudioBlueprint, MVStoryboard, ScenePlan
from infrastructure.providers.registry import provider_service


logger = logging.getLogger("mvfactory.agent.director")

SYSTEM_PROMPT = """你是一位顶级的音乐视频（MV）AI 视觉导演，擅长用程序化代码（Remotion + React + Canvas/SVG/CSS/Shader）结合可选 AI 生图素材打造高质感音画同步 MV。
你的任务是根据：
1. 用户完全自定义的风格规范（StyleProfile：视觉提示词、色板、排版、动效强度、纯代码或混合生图模式、自定义代码指令）
2. 歌曲的结构化音频解析蓝图（BPM、段落起止时间、能量曲线、歌词）

输出严格符合 `MVStoryboard` Schema 的分镜脚本：
- 每个 Scene 必须紧密贴合音频段落（start_sec / end_sec 覆盖全曲、无重叠、无缝衔接）。
- 如果用户选择了 `pure_code` 模式，所有 Scene 的 `background_mode` 只能选择 `shader_code` / `particles_code` / `geometric_code`，`image_prompt` 留空。
- 如果用户选择了 `hybrid_image` 模式，在高潮（chorus）或开场（intro）等关键段落合理使用 `hybrid_ai_image` 并编写极高质量的英文画面生成提示词 `image_prompt`，其余段落使用纯代码动效，形成视觉张力与节奏对比。
- 严格遵循用户自定义的色板（palette）和负面排除词（negative_prompt）。
"""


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
    transition = motion.get("transition_style", "zoom_blur")

    scenes: list[ScenePlan] = []
    bg_cycle = ["shader_code", "geometric_code", "particles_code"]
    layout_map = {
        "intro": "center_hero",
        "verse": "bottom_cinema",
        "pre_chorus": "kinetic_split",
        "chorus": "center_hero",
        "bridge": "floating_orbit",
        "outro": "bottom_cinema",
    }
    camera_map = {
        "intro": "slow_pan",
        "verse": "orbit_drift",
        "pre_chorus": "pulse_zoom",
        "chorus": "beat_shake",
        "bridge": "orbit_drift",
        "outro": "static_focus",
    }

    for idx, section in enumerate(blueprint.sections):
        use_image = render_mode == "hybrid_image" and section.label in {"intro", "chorus"}
        bg_mode = "hybrid_ai_image" if use_image else bg_cycle[idx % len(bg_cycle)]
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
                background_mode=bg_mode,  # type: ignore[arg-type]
                image_prompt=img_prompt,
                lyric_layout=layout_map.get(section.label, "center_hero"),  # type: ignore[arg-type]
                camera_motion=camera_map.get(section.label, "pulse_zoom"),  # type: ignore[arg-type]
                transition_in=transition if idx > 0 else "crossfade",  # type: ignore[arg-type]
                accent_color=scene_accent,
            )
        )

    return MVStoryboard(
        concept_summary=f"为《{title}》({artist or '独立音乐人'}) 定制的 {style.get('name', '自定义')} 音画同步 MV 分镜，BPM {blueprint.bpm}，共 {len(scenes)} 个核心视听段落。",
        art_direction=f"{visual_prompt} | 渲染模式: {render_mode} | 主色: {primary} / {secondary} / {accent}",
        cover_image_prompt=(
            f"Album cover artwork for '{title}', {visual_prompt}, bold composition, {primary} and {secondary} glow, no text"
            if render_mode == "hybrid_image"
            else ""
        ),
        scenes=scenes,
    )


def run_style_director(
    *,
    title: str,
    artist: str,
    style: dict[str, Any],
    blueprint: AudioBlueprint,
    provider_name: str = "openai",
    model_name: str = "",
) -> MVStoryboard:
    """Invoke Style Director LLM (via reused RelayChatModel) or deterministic synth when local/unconfigured."""
    can_call_provider = (
        settings.APP_ENV != "test"
        and settings.AGENT_RUNTIME == "provider"
        and bool(provider_service.status().get(provider_name, {}).get("configured"))
    )
    if not can_call_provider:
        logger.info("director_using_deterministic_mode title=%s", title)
        return _deterministic_storyboard(title, artist, style, blueprint)

    try:
        resolved_provider, resolved_model = provider_service.resolve_model(provider_name, model_name or None)
        chat_model = provider_service.chat_model(resolved_provider, resolved_model)
        structured = chat_model.with_structured_output(MVStoryboard)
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
        result = structured.invoke(
            [
                SystemMessage(content=SYSTEM_PROMPT),
                HumanMessage(content=json.dumps(user_payload, ensure_ascii=False)),
            ]
        )
        if isinstance(result, MVStoryboard) and result.scenes:
            return result
    except Exception as exc:
        logger.warning("director_provider_failed_falling_back err=%s", exc)

    return _deterministic_storyboard(title, artist, style, blueprint)
