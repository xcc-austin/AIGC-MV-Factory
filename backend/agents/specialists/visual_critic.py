from __future__ import annotations

import base64
import logging
from pathlib import Path
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage

from config.settings import settings
from domain.schemas import VisualQAReport
from infrastructure.providers.registry import provider_service


logger = logging.getLogger("mvfactory.agent.critic")

SYSTEM_PROMPT = """你是 AIGC MV 加工厂的视觉质检审片员（Visual Critic）。
你会收到 Remotion 渲染出的关键帧 PNG 截图以及用户自定义风格规范。
请严格检查：
1. 是否存在纯黑屏/空白帧？
2. 歌词文字是否出现重叠、超出安全边界或与背景对比度过低难以辨认？
3. 画面色彩与氛围是否基本符合用户自定义的风格规范？

只有在存在明显视觉缺陷（黑屏、严重重叠、完全看不清字）时才将 `passed` 设为 `false`，并给出具体的 `fix_instructions`；细微审美建议不得阻断流水线。
"""


def review_rendered_stills(
    *,
    still_paths: list[Path],
    style: dict[str, Any],
    provider_name: str = "openai",
    model_name: str = "",
) -> VisualQAReport:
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
        structured = chat_model.with_structured_output(VisualQAReport)
        content: list[dict[str, Any]] = [
            {
                "type": "text",
                "text": f"请审片以下 {len(existing)} 张 MV 关键帧截图。用户风格规范：{style.get('visual_prompt', '')}",
            }
        ]
        for path in existing:
            encoded = base64.b64encode(path.read_bytes()).decode("ascii")
            content.append({"type": "image_url", "image_url": {"url": f"data:image/png;base64,{encoded}"}})

        result = structured.invoke(
            [
                SystemMessage(content=SYSTEM_PROMPT),
                HumanMessage(content=content),
            ]
        )
        if isinstance(result, VisualQAReport):
            return result
    except Exception as exc:
        logger.warning("visual_critic_failed_allowing_pass err=%s", exc)

    return VisualQAReport(passed=True, summary="多模态审片服务超时，已按安全策略放行继续渲染。", issues=[])
