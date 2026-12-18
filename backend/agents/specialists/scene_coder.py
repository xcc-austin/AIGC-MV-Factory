from __future__ import annotations

import json
import logging
import re
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage

from config.settings import settings
from domain.schemas import AudioBlueprint, GeneratedSceneCode, MVStoryboard, ScenePlan
from infrastructure.providers.registry import provider_service


logger = logging.getLogger("mvfactory.agent.coder")

SYSTEM_PROMPT = """你是 Remotion + React + TypeScript MV 特效工程师。
请根据传入的分镜 ScenePlan、用户自定义 StyleProfile 和音频蓝图，生成单个高质感、可零报错编译通过的 Remotion 场景组件（TSX）。

你必须遵守以下硬约束：
1. 只能从 `react`、`remotion` 和 `../../primitives` 导入模块，禁止引入任何未安装的第三方 npm 包。
2. 可用原语组件（`../../primitives`）：
   - `AudioReactiveBackground` (props: `{ mode, palette, bass, energy, high, imageSrc?, shaderMood?, density? }`)
   - `BeatPulseContainer` (props: `{ cameraMotion, bass, energy, beatReactivity, cameraIntensity, children }`)
   - `KineticLyrics` (props: `{ lines, currentTimeSec, typography, palette, layout, accentColor, energy }`)
   - `AudioSpectrum` (props: `{ bass, energy, high, accentColor, secondaryColor, enabled }`)
   - `SceneTransition` (props: `{ type, frame, durationInFrames, children }`)
3. 组件必须具名导出 `export const <ComponentName>: React.FC<SceneComponentProps> = (...) => { ... };`
   其中 `SceneComponentProps` 从 `../../types/mv` 导入。
4. 代码必须 100% 确定性（禁止 `Math.random()`，只能使用 `frame`、`fps`、正弦/余弦函数或 `remotion` 的 `random()`）。
5. 优先保证视觉高级感、排版呼吸感、高对比度可读性，绝不能遮挡歌词。
"""


def _safe_component_name(scene_id: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9]", "_", scene_id).strip("_")
    parts = [p.capitalize() for p in cleaned.split("_") if p]
    return "MV" + "".join(parts or ["Scene"])


def _template_scene_tsx(
    scene: ScenePlan,
    component_name: str,
    style: dict[str, Any],
    asset_rel_path: str | None,
) -> str:
    palette = style.get("palette") or {}
    typography = style.get("typography") or {}
    motion = style.get("motion_config") or {}
    bg_color = palette.get("background", "#09090B")
    primary = palette.get("primary", "#8B5CF6")
    secondary = palette.get("secondary", "#06B6D4")
    accent = scene.accent_color or palette.get("accent", "#F59E0B")
    text_color = palette.get("text", "#F8FAFC")
    shader_mood = motion.get("shader_mood", "aurora_grid")
    beat_react = float(motion.get("beat_reactivity", 0.75))
    cam_motion = float(motion.get("camera_motion", 0.6))
    density = float(motion.get("visual_density", 0.65))
    spectrum_enabled = "true" if motion.get("spectrum_enabled", True) else "false"
    img_prop = f'imageSrc={{{json.dumps(asset_rel_path)}}}' if asset_rel_path else ""

    return f"""import React from "react";
import {{ AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig }} from "remotion";
import {{
  AudioReactiveBackground,
  AudioSpectrum,
  BeatPulseContainer,
  KineticLyrics,
  SceneTransition,
}} from "../../primitives";
import type {{ SceneComponentProps }} from "../../types/mv";

export const {component_name}: React.FC<SceneComponentProps> = ({{
  scene,
  blueprint,
  style,
  sceneStartFrame,
  sceneDurationInFrames,
}}) => {{
  const localFrame = useCurrentFrame();
  const {{ fps }} = useVideoConfig();
  const globalFrame = sceneStartFrame + localFrame;
  const currentTimeSec = globalFrame / fps;

  const curveIndex = Math.min(
    Math.max(0, Math.floor(currentTimeSec * 10)),
    Math.max(0, blueprint.energy_curve.length - 1),
  );
  const energy = blueprint.energy_curve[curveIndex] ?? 0.5;
  const bass = blueprint.bass_curve[curveIndex] ?? energy;
  const high = blueprint.high_curve[curveIndex] ?? energy * 0.6;

  const badgeOpacity = interpolate(localFrame, [0, 18], [0, 0.85], {{
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  }});

  const palette = {{
    background: style.palette?.background || {json.dumps(bg_color)},
    primary: style.palette?.primary || {json.dumps(primary)},
    secondary: style.palette?.secondary || {json.dumps(secondary)},
    accent: {json.dumps(accent)},
    text: style.palette?.text || {json.dumps(text_color)},
  }};

  return (
    <AbsoluteFill style={{{{ backgroundColor: palette.background, overflow: "hidden" }}}}>
      <SceneTransition
        type={{{json.dumps(scene.transition_in)}}}
        frame={{localFrame}}
        durationInFrames={{sceneDurationInFrames}}
      >
        <BeatPulseContainer
          cameraMotion={{{json.dumps(scene.camera_motion)}}}
          bass={{bass}}
          energy={{energy}}
          beatReactivity={{{beat_react}}}
          cameraIntensity={{{cam_motion}}}
        >
          <AudioReactiveBackground
            mode={{{json.dumps(scene.background_mode)}}}
            palette={{palette}}
            bass={{bass}}
            energy={{energy}}
            high={{high}}
            shaderMood={{{json.dumps(shader_mood)}}}
            density={{{density}}}
            {img_prop}
          />
        </BeatPulseContainer>

        {{/* Editorial section header */}}
        <div
          style={{{{
            position: "absolute",
            top: 42,
            left: 56,
            right: 56,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            opacity: badgeOpacity,
            fontFamily: style.typography?.font_family || {json.dumps(typography.get("font_family", "Inter, sans-serif"))},
            color: palette.text,
            letterSpacing: "0.18em",
            fontSize: 16,
            textTransform: "uppercase",
          }}}}
        >
          <span>{{scene.section_label}} · {{Math.round(blueprint.bpm)}} BPM</span>
          <span style={{{{ color: palette.accent }}}}>{{scene.title}}</span>
        </div>

        <KineticLyrics
          lines={{blueprint.lyrics}}
          currentTimeSec={{currentTimeSec}}
          typography={{style.typography}}
          palette={{palette}}
          layout={{{json.dumps(scene.lyric_layout)}}}
          accentColor={{palette.accent}}
          energy={{energy}}
        />

        <AudioSpectrum
          bass={{bass}}
          energy={{energy}}
          high={{high}}
          accentColor={{palette.accent}}
          secondaryColor={{palette.secondary}}
          enabled={{{spectrum_enabled}}}
        />
      </SceneTransition>
    </AbsoluteFill>
  );
}};
"""


def generate_scene_code(
    *,
    scene: ScenePlan,
    style: dict[str, Any],
    blueprint: AudioBlueprint,
    asset_rel_path: str | None = None,
    fix_feedback: str = "",
    provider_name: str = "openai",
    model_name: str = "",
) -> GeneratedSceneCode:
    component_name = _safe_component_name(scene.scene_id)
    can_call_provider = (
        settings.APP_ENV != "test"
        and settings.AGENT_RUNTIME == "provider"
        and bool(provider_service.status().get(provider_name, {}).get("configured"))
    )

    if can_call_provider:
        try:
            resolved_provider, resolved_model = provider_service.resolve_model(provider_name, model_name or None)
            chat_model = provider_service.chat_model(resolved_provider, resolved_model)
            structured = chat_model.with_structured_output(GeneratedSceneCode)
            prompt_data = {
                "component_name": component_name,
                "scene": scene.model_dump(),
                "style": style,
                "asset_rel_path": asset_rel_path,
                "bpm": blueprint.bpm,
                "fix_feedback": fix_feedback,
            }
            generated = structured.invoke(
                [
                    SystemMessage(content=SYSTEM_PROMPT),
                    HumanMessage(content=json.dumps(prompt_data, ensure_ascii=False)),
                ]
            )
            if (
                isinstance(generated, GeneratedSceneCode)
                and f"export const {component_name}" in generated.tsx_code
                and "Math.random" not in generated.tsx_code
            ):
                return generated
        except Exception as exc:
            logger.warning("coder_provider_failed_falling_back scene=%s err=%s", scene.scene_id, exc)

    tsx_code = _template_scene_tsx(scene, component_name, style, asset_rel_path)
    return GeneratedSceneCode(
        scene_id=scene.scene_id,
        component_name=component_name,
        tsx_code=tsx_code,
        notes="Generated with deterministic Remotion visual primitives template",
    )


def build_job_composition_tsx(
    job_id: str,
    storyboard: MVStoryboard,
    scene_files: list[GeneratedSceneCode],
    fps: int,
) -> str:
    imports = "\n".join(
        f'import {{ {item.component_name} }} from "./{item.component_name}";'
        for item in scene_files
    )
    sequences = []
    for scene, code_item in zip(storyboard.scenes, scene_files):
        start_frame = max(0, int(round(scene.start_sec * fps)))
        duration_frames = max(1, int(round((scene.end_sec - scene.start_sec) * fps)))
        sequences.append(
            f"""      <Sequence from={{{start_frame}}} durationInFrames={{{duration_frames}}} name={{{json.dumps(scene.scene_id)}}}>
        <{code_item.component_name}
          scene={{{json.dumps(scene.model_dump(), ensure_ascii=False)}}}
          blueprint={{blueprint}}
          style={{style}}
          sceneStartFrame={{{start_frame}}}
          sceneDurationInFrames={{{duration_frames}}}
        />
      </Sequence>"""
        )
    seq_block = "\n".join(sequences)
    return f"""import React from "react";
import {{ AbsoluteFill, Audio, Sequence, staticFile }} from "remotion";
import type {{ MVJobCompositionProps }} from "../../types/mv";
{imports}

export const GeneratedJobComposition: React.FC<MVJobCompositionProps> = ({{
  blueprint,
  style,
  audioPublicPath,
}}) => {{
  return (
    <AbsoluteFill style={{{{ backgroundColor: style.palette?.background || "#09090B" }}}}>
      {{audioPublicPath ? <Audio src={{staticFile(audioPublicPath)}} /> : null}}
{seq_block}
    </AbsoluteFill>
  );
}};
"""
