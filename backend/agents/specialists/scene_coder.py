from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass, field
from typing import Any

from langchain.agents import create_agent
from langchain.agents.structured_output import ToolStrategy
from langchain_core.messages import HumanMessage
from langchain_core.tools import tool
from langgraph.prebuilt import ToolRuntime

from agents.runtime import build_specialist_middleware
from config.settings import ROOT_DIR, settings
from domain.schemas import AudioBlueprint, GeneratedSceneCode, MVStoryboard, ScenePlan
from infrastructure.providers.registry import provider_service
from skills.registry import skill_registry


logger = logging.getLogger("mvfactory.agent.coder")

SYSTEM_PROMPT = """你是顶级 Remotion + React + TypeScript 原创视觉与动态排版工程师 Agent。
你的使命是**拒绝固定模板**——根据当前这一幕分镜的 `visual_concept`、`background_mode`、`lyric_layout`、`camera_motion`、`transition_in`、歌曲故事和音频三频实时数据，**完全从零编写独一无二的 Remotion TSX 场景组件代码**。

可用工具：
- `inspect_scene_audio_window`：查询本幕精确的鼓点时刻、低频峰值与时间轴歌词。
- `inspect_renderer_types`：查看 `renderer/src/types/mv.ts` 精确的 TypeScript 类型契约。
- `validate_remotion_tsx`：提交最终代码前，先对生成的 TSX 进行静态语法与规范自检，如有问题立刻修复。
- `read_coding_skill`：按需读取 `.md` 编码规范技能文档。

硬约束：
1. 直接用 React + Inline CSS + SVG 滤镜/路径/几何/噪声纹理 + Remotion `interpolate`/`spring`/`AbsoluteFill`/`Img`/`staticFile` 写出贴合该场景意象的专属画面、原创歌词动态排版与专属转场；**必须把 `scene.keyframes` 中的每一个精确时间点（`kfLocalFrame = Math.round((kf.time_sec - scene.start_sec) * fps)`）以及 `transition_in` / `transition_out` 真实编码进时间轴插值与画面状态变化中**。
2. 只能从 `react`、`remotion` 和（可选）`../../primitives`、`../../types/mv` 导入模块，禁止引入任何未安装的第三方 npm 包。
3. 组件必须具名导出 `export const <ComponentName>: React.FC<SceneComponentProps> = (...) => { ... };`。
4. 100% 确定性渲染：禁止 `Math.random()` 或 `Date.now()`。
5. 若提供了 `asset_rel_path`（混合生图模式），使用 `<Img src={staticFile(asset_rel_path)} ... />` 结合原创光影遮罩与前景动效融合呈现。
"""

_ALLOWED_IMPORTS_RE = re.compile(r"""from\s+["']([^"']+)["']""")


def _safe_component_name(scene_id: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9]", "_", scene_id).strip("_")
    parts = [p.capitalize() for p in cleaned.split("_") if p]
    return "MV" + "".join(parts or ["Scene"])


def static_validate_remotion_tsx(tsx_code: str, component_name: str) -> list[str]:
    """Fast deterministic static verifier used by SceneCoderAgent's validation tool."""
    issues: list[str] = []
    if f"export const {component_name}" not in tsx_code:
        issues.append(f"缺少具名导出 `export const {component_name}: React.FC<SceneComponentProps>`")
    if "Math.random" in tsx_code:
        issues.append("禁止使用 Math.random()，请改用 frame / Math.sin / remotion 的 random()")
    if "Date.now" in tsx_code or "new Date(" in tsx_code:
        issues.append("禁止使用 Date.now() / new Date()，动画必须 100% 由 frame 确定性驱动")
    allowed = {"react", "remotion", "../../primitives", "../../types/mv"}
    for mod in _ALLOWED_IMPORTS_RE.findall(tsx_code):
        if mod not in allowed:
            issues.append(f"不允许导入未安装模块 `{mod}`（仅允许 {sorted(allowed)}）")
    if tsx_code.count("{") != tsx_code.count("}"):
        issues.append("大括号 `{` 与 `}` 数量不匹配")
    return issues


@dataclass
class SceneCoderContext:
    component_name: str
    scene: ScenePlan
    blueprint: AudioBlueprint
    style: dict[str, Any]
    asset_rel_path: str | None = None
    skills_used: list[dict[str, str]] = field(default_factory=list)


@tool("inspect_scene_audio_window")
def inspect_scene_audio_window_tool(runtime: ToolRuntime[SceneCoderContext]) -> str:
    """获取当前这一幕时间窗内的精确节拍时刻、低频/能量峰值以及同步歌词列表。"""
    ctx = runtime.context
    s = ctx.scene
    bp = ctx.blueprint
    start_i = max(0, int(s.start_sec * 10))
    end_i = min(len(bp.energy_curve), max(start_i + 1, int(s.end_sec * 10)))
    beats = [round(b, 3) for b in bp.beat_times if s.start_sec <= b <= s.end_sec][:40]
    lyrics = [
        {"start_sec": l.start_sec, "end_sec": l.end_sec, "text": l.text}
        for l in bp.lyrics
        if l.end_sec >= s.start_sec and l.start_sec <= s.end_sec
    ]
    return json.dumps(
        {
            "scene_id": s.scene_id,
            "start_sec": s.start_sec,
            "end_sec": s.end_sec,
            "bpm": bp.bpm,
            "beats_in_scene": beats,
            "energy_peak": round(max(bp.energy_curve[start_i:end_i] or [0.5]), 3),
            "bass_peak": round(max(bp.bass_curve[start_i:end_i] or [0.5]), 3),
            "lyrics_in_scene": lyrics[:20],
        },
        ensure_ascii=False,
    )


@tool("inspect_renderer_types")
def inspect_renderer_types_tool() -> str:
    """读取 Remotion 渲染端 `renderer/src/types/mv.ts` 的精确 TypeScript 类型定义，确保组件零类型报错。"""
    types_file = ROOT_DIR / "renderer" / "src" / "types" / "mv.ts"
    if not types_file.is_file():
        return "未找到 mv.ts"
    return types_file.read_text(encoding="utf-8")[:3500]


@tool("validate_remotion_tsx")
def validate_remotion_tsx_tool(tsx_code: str, runtime: ToolRuntime[SceneCoderContext]) -> str:
    """对编写好的 Remotion TSX 代码执行静态安全与导出规范检查，返回通过状态或待修复问题列表。"""
    issues = static_validate_remotion_tsx(tsx_code, runtime.context.component_name)
    return json.dumps({"valid": len(issues) == 0, "issues": issues}, ensure_ascii=False)


@tool("read_coding_skill")
def read_coding_skill_tool(skill_name: str, runtime: ToolRuntime[SceneCoderContext]) -> str:
    """按需读取指定 Markdown (.md) 编码与特效技能文档。"""
    entry = skill_registry.get(skill_name)
    if entry is None or not entry.enabled or entry.hidden:
        return f"未找到已启用技能 {skill_name}"
    if not any(item["skill"] == entry.name for item in runtime.context.skills_used):
        runtime.context.skills_used.append(
            {
                "agent": "scene_coder_agent",
                "skill": entry.name,
                "version": entry.version,
                "hash": entry.content_hash,
                "reason": "langchain_tool_read",
            }
        )
    return f"# Skill: /{entry.name}\n\n{entry.body}"


SCENE_CODER_TOOLS = [
    inspect_scene_audio_window_tool,
    inspect_renderer_types_tool,
    validate_remotion_tsx_tool,
    read_coding_skill_tool,
]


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
    shader_mood = motion.get("shader_mood", "")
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


def build_scene_coder_agent(chat_model: Any, *, system_prompt: str):
    """Build the Scene Coder specialist using LangChain 1.2 `create_agent` + `ToolStrategy`."""
    return create_agent(
        model=chat_model,
        tools=SCENE_CODER_TOOLS,
        system_prompt=system_prompt,
        context_schema=SceneCoderContext,
        response_format=ToolStrategy(GeneratedSceneCode),
        middleware=build_specialist_middleware(run_limit=12, max_tool_retries=2),
        name="scene_coder_agent",
    )


def generate_scene_code(
    *,
    scene: ScenePlan,
    style: dict[str, Any],
    blueprint: AudioBlueprint,
    asset_rel_path: str | None = None,
    fix_feedback: str = "",
    provider_name: str = "openai",
    model_name: str = "",
    selected_skills: list[str] | None = None,
) -> tuple[GeneratedSceneCode, list[dict[str, str]]]:
    """Run the LangChain 1.2 `create_agent` Scene Coder (with offline deterministic test fallback)."""
    component_name = _safe_component_name(scene.scene_id)
    skill_block, skills_used = skill_registry.load_skills_for_agent(
        agent_role="scene_coder",
        categories={"coding"},
        explicit_names=["audio-reactive-remotion"],
        user_invoked_skills=selected_skills,
    )
    can_call_provider = (
        settings.APP_ENV != "test"
        and settings.AGENT_RUNTIME == "provider"
        and bool(provider_service.status().get(provider_name, {}).get("configured"))
    )

    if can_call_provider:
        try:
            resolved_provider, resolved_model = provider_service.resolve_model(provider_name, model_name or None)
            chat_model = provider_service.chat_model(resolved_provider, resolved_model)
            coder_agent = build_scene_coder_agent(
                chat_model,
                system_prompt=f"{SYSTEM_PROMPT}\n\n{skill_block}",
            )
            ctx = SceneCoderContext(
                component_name=component_name,
                scene=scene,
                blueprint=blueprint,
                style=style,
                asset_rel_path=asset_rel_path,
                skills_used=list(skills_used),
            )
            prompt_data = {
                "component_name": component_name,
                "scene": scene.model_dump(),
                "style": style,
                "asset_rel_path": asset_rel_path,
                "bpm": blueprint.bpm,
                "fix_feedback": fix_feedback,
            }
            res = coder_agent.invoke(
                {"messages": [HumanMessage(content=json.dumps(prompt_data, ensure_ascii=False))]},
                context=ctx,
            )
            generated = res.get("structured_response")
            if (
                isinstance(generated, GeneratedSceneCode)
                and not static_validate_remotion_tsx(generated.tsx_code, component_name)
            ):
                return generated, ctx.skills_used
        except Exception as exc:
            logger.warning("coder_agent_failed_falling_back scene=%s err=%s", scene.scene_id, exc)

    tsx_code = _template_scene_tsx(scene, component_name, style, asset_rel_path)
    return (
        GeneratedSceneCode(
            scene_id=scene.scene_id,
            component_name=component_name,
            tsx_code=tsx_code,
            notes="Generated in offline/local fallback mode",
        ),
        skills_used,
    )


def build_job_entry_tsx() -> str:
    """Isolated per-job Remotion root entry point eliminating multi-job race conditions."""
    return """import React from "react";
import { Composition, registerRoot } from "remotion";
import { GeneratedJobComposition } from "./JobComposition";
import type { MVJobCompositionProps } from "../../types/mv";

function dimensionsFor(aspectRatio: string): { width: number; height: number } {
  if (aspectRatio === "9:16") return { width: 1080, height: 1920 };
  if (aspectRatio === "1:1") return { width: 1080, height: 1080 };
  return { width: 1920, height: 1080 };
}

const defaultProps: MVJobCompositionProps = {
  jobId: "job",
  title: "MV",
  artist: "",
  fps: 30,
  aspectRatio: "16:9",
  durationInFrames: 180,
  blueprint: {
    duration_sec: 6,
    sample_rate: 22050,
    bpm: 120,
    beat_times: [],
    downbeat_times: [],
    energy_curve: [0.5],
    bass_curve: [0.5],
    high_curve: [0.5],
    waveform_peaks: [0.5],
    sections: [],
    lyrics: [],
  },
  style: {
    name: "Custom",
    visual_prompt: "",
    render_mode: "pure_code",
    aspect_ratio: "16:9",
    fps: 30,
    palette: {
      background: "#09090B",
      primary: "#8B5CF6",
      secondary: "#06B6D4",
      accent: "#F59E0B",
      text: "#F8FAFC",
    },
    typography: {},
    motion_config: {},
  },
};

const JobRoot: React.FC = () => (
  <Composition
    id="MVFactoryMain"
    component={GeneratedJobComposition}
    durationInFrames={180}
    fps={30}
    width={1920}
    height={1080}
    defaultProps={defaultProps}
    calculateMetadata={async ({ props }) => {
      const dims = dimensionsFor(String(props.aspectRatio || "16:9"));
      return {
        fps: Number(props.fps || 30),
        durationInFrames: Math.max(30, Number(props.durationInFrames || 180)),
        width: dims.width,
        height: dims.height,
      };
    }}
  />
);

registerRoot(JobRoot);
"""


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
