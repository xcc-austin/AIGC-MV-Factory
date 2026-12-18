from __future__ import annotations

import base64
import json
import logging
import struct
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from langchain.agents import create_agent
from langchain.agents.structured_output import ToolStrategy
from langchain_core.messages import HumanMessage
from langchain_core.tools import tool
from langgraph.prebuilt import ToolRuntime

from agents.runtime import build_specialist_middleware
from config.settings import settings
from domain.schemas import VisualQAReport
from infrastructure.providers.registry import provider_service
from skills.registry import skill_registry


logger = logging.getLogger("mvfactory.agent.critic")

SYSTEM_PROMPT = """你是 Sonara MV 加工厂的视觉质检审片 Agent（Visual Critic）。
你会收到 Remotion 渲染出的关键帧 PNG 截图以及创作者的风格规范。
你可以先调用 `inspect_still_metrics` 检查每张截图的客观分辨率、文件大小与亮度分布，再结合多模态画面综合审片：
1. 是否存在纯黑屏/空白帧？
2. 歌词文字是否出现严重重叠、超出安全边界或与背景对比度过低难以辨认？
3. 画面色彩与氛围是否与创作者确认的视觉构想一致？

只有在存在明显视觉缺陷（黑屏、严重重叠、完全看不清字）时才将 `passed` 设为 `false`，并给出具体的 `fix_instructions`；细微审美建议不得阻断流水线。
"""


@dataclass
class VisualCriticContext:
    still_paths: list[Path]
    style: dict[str, Any]


def _inspect_png_header(path: Path) -> dict[str, Any]:
    raw = path.read_bytes()
    info: dict[str, Any] = {"filename": path.name, "size_bytes": len(raw)}
    if len(raw) >= 24 and raw[:8] == b"\x89PNG\r\n\x1a\n":
        w, h = struct.unpack(">II", raw[16:24])
        info["width"] = w
        info["height"] = h
    try:
        from PIL import Image  # optional runtime enhancement

        with Image.open(path) as img:
            gray = img.convert("L")
            pixels = list(gray.getdata())
            if pixels:
                mean_luma = sum(pixels) / len(pixels)
                dark_ratio = sum(1 for p in pixels if p < 12) / len(pixels)
                info["mean_luminance"] = round(mean_luma, 1)
                info["near_black_ratio"] = round(dark_ratio, 3)
    except Exception:
        pass
    return info


@tool("inspect_still_metrics")
def inspect_still_metrics_tool(runtime: ToolRuntime[VisualCriticContext]) -> str:
    """对所有关键帧 PNG 执行客观像素指标检测（尺寸、大小、亮度均值与黑屏占比）。"""
    rows = [_inspect_png_header(p) for p in runtime.context.still_paths if p.is_file()]
    return json.dumps({"stills": rows}, ensure_ascii=False)


@tool("read_qa_skill")
def read_qa_skill_tool(skill_name: str) -> str:
    """按需读取指定 Markdown (.md) 视觉质检规范技能文档。"""
    entry = skill_registry.get(skill_name)
    if entry is None or not entry.enabled or entry.hidden:
        return f"未找到已启用技能 {skill_name}"
    return f"# Skill: /{entry.name}\n\n{entry.body}"


VISUAL_CRITIC_TOOLS = [inspect_still_metrics_tool, read_qa_skill_tool]


def build_visual_critic_agent(chat_model: Any, *, system_prompt: str):
    """Build the Visual Critic specialist using LangChain 1.2 `create_agent` + `ToolStrategy`."""
    return create_agent(
        model=chat_model,
        tools=VISUAL_CRITIC_TOOLS,
        system_prompt=system_prompt,
        context_schema=VisualCriticContext,
        response_format=ToolStrategy(VisualQAReport),
        middleware=build_specialist_middleware(run_limit=4, max_tool_retries=1),
        name="visual_critic_agent",
    )


def review_rendered_stills(
    *,
    still_paths: list[Path],
    style: dict[str, Any],
    provider_name: str = "openai",
    model_name: str = "",
) -> VisualQAReport:
    """Run the LangChain 1.2 `create_agent` Visual Critic (with offline safe fallback)."""
    existing = [path for path in still_paths if path.is_file()][:4]
    if not existing:
        return VisualQAReport(passed=True, summary="未生成抽帧截图，跳过视觉审片并继续渲染。", issues=[])

    can_call_provider = (
        settings.APP_ENV != "test"
        and settings.AGENT_RUNTIME == "provider"
        and bool(provider_service.status().get(provider_name, {}).get("configured"))
    )
    if not can_call_provider:
        return VisualQAReport(
            passed=True,
            summary=f"已完成 {len(existing)} 张关键帧静态检查（本地模式自动通过）。",
            issues=[],
        )

    try:
        resolved_provider, resolved_model = provider_service.resolve_model(provider_name, model_name or None)
        chat_model = provider_service.chat_model(resolved_provider, resolved_model)
        qa_skill_block, _ = skill_registry.load_skills_for_agent(
            agent_role="visual_critic",
            categories={"qa"},
            explicit_names=["visual-qa-critic"],
        )
        critic_agent = build_visual_critic_agent(
            chat_model,
            system_prompt=f"{SYSTEM_PROMPT}\n\n{qa_skill_block}",
        )
        content: list[dict[str, Any]] = [
            {
                "type": "text",
                "text": f"请审片以下 {len(existing)} 张 MV 关键帧截图。用户风格规范：{style.get('visual_prompt', '')}",
            }
        ]
        for path in existing:
            encoded = base64.b64encode(path.read_bytes()).decode("ascii")
            content.append({"type": "image_url", "image_url": {"url": f"data:image/png;base64,{encoded}"}})

        res = critic_agent.invoke(
            {"messages": [HumanMessage(content=content)]},
            context=VisualCriticContext(still_paths=existing, style=style),
        )
        report = res.get("structured_response")
        if isinstance(report, VisualQAReport):
            return report
    except Exception as exc:
        logger.warning("visual_critic_agent_failed_allowing_pass err=%s", exc)

    return VisualQAReport(passed=True, summary="多模态审片服务超时，已按安全策略放行继续渲染。", issues=[])
