from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage

from config.settings import ROOT_DIR, settings
from infrastructure.providers.registry import provider_service


logger = logging.getLogger("mvfactory.agent.memory")

MEMORY_DIR = ROOT_DIR / "workspace" / "memory"

# Codex-style context window & high-water rolling compaction thresholds (1M-class models)
# Effective window: 272,000 * 95% = 258,400 tokens; auto-compact triggers at ~90% (~232,560 tokens)
RAW_CONTEXT_WINDOW_TOKENS = 272_000
EFFECTIVE_WINDOW_RATIO = 0.95
CONTEXT_BUDGET_TOKENS = int(RAW_CONTEXT_WINDOW_TOKENS * EFFECTIVE_WINDOW_RATIO)  # 258,400
AUTO_COMPACT_RATIO = 0.90
AUTO_COMPACT_TOKEN_THRESHOLD = int(CONTEXT_BUDGET_TOKENS * AUTO_COMPACT_RATIO)  # 232,560
AUTO_COMPACT_MIN_MESSAGES = 120
HOT_WINDOW_MESSAGES = 24  # Auto-compact preserves the most recent 12 user+assistant turns verbatim
MANUAL_HOT_WINDOW = 2  # Explicit /compact keeps the latest turn verbatim and folds everything earlier

COMPACTION_SYSTEM_PROMPT = """你是 Codex 风格的上下文压缩引擎（Context Compactor）。
请把下面较早的对话记录（以及已有的历史摘要）无损压缩成一份高密度、结构化的 Markdown 检查点摘要，供主控 Agent 在后续对话中无缝延续记忆。

严格保留以下 4 项（没有的项可略去，控制在 450 字以内，不要废话）：
- **曲目与核心目标**：歌名、歌手、版本、曲风、情绪核心
- **已确认的创作共识**：视觉风格、色板、画幅、帧率、渲染模式（纯代码/混合）、动效或歌词要求
- **已排除/否定的方向**：用户明确表示不要的风格或做法
- **当前进度与待决点**：下一步要推进什么、音频是否已上传
"""


def estimate_tokens(text: str) -> int:
    """Fast bilingual token estimator (~1.25 CJK chars/tok, ~4 ASCII chars/tok)."""
    if not text:
        return 0
    cjk = len(re.findall(r"[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]", text))
    other = max(0, len(text) - cjk)
    return max(1, int(cjk * 0.85 + other / 3.8))


def estimate_messages_tokens(messages: list[dict[str, Any]], checkpoint_summary: str = "") -> int:
    total = estimate_tokens(checkpoint_summary)
    for msg in messages:
        total += estimate_tokens(str(msg.get("content", "")))
        for q in msg.get("questions") or []:
            total += estimate_tokens(str(q.get("question", "")))
            total += sum(estimate_tokens(str(o)) for o in (q.get("options") or []))
    return total


# ---------------- Layer A: Persistent Cross-Session User Memory (.md) ----------------

def _memory_file(owner: str) -> Path:
    safe_owner = re.sub(r"[^a-zA-Z0-9_-]", "_", owner or "director").strip("_") or "director"
    MEMORY_DIR.mkdir(parents=True, exist_ok=True)
    return MEMORY_DIR / f"{safe_owner}_memory.md"


def load_user_memory_facts(owner: str) -> list[str]:
    path = _memory_file(owner)
    if not path.is_file():
        return []
    facts: list[str] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if stripped.startswith("- "):
            item = stripped[2:].strip()
            if item and item not in facts:
                facts.append(item)
    return facts


def append_user_memory_facts(owner: str, new_facts: list[str], *, max_facts: int = 24) -> list[str]:
    cleaned_new = [
        re.sub(r"\s+", " ", str(f).lstrip("-•* ").strip())[:140]
        for f in (new_facts or [])
        if str(f).strip()
    ]
    if not cleaned_new:
        return load_user_memory_facts(owner)

    existing = load_user_memory_facts(owner)
    merged = list(existing)
    for fact in cleaned_new:
        if fact not in merged:
            merged.append(fact)
    merged = merged[-max_facts:]

    body = "# Sonara 创作者长期记忆\n\n" + "\n".join(f"- {item}" for item in merged) + "\n"
    _memory_file(owner).write_text(body, encoding="utf-8")
    return merged


def clear_user_memory(owner: str) -> None:
    path = _memory_file(owner)
    if path.is_file():
        path.unlink()


def format_user_memory_block(owner: str) -> tuple[str, int]:
    facts = load_user_memory_facts(owner)
    if not facts:
        return "", 0
    lines = "\n".join(f"- {f}" for f in facts)
    return f"## 创作者长期记忆（跨会话偏好，可直接参考无需反复询问）\n{lines}", len(facts)


# ---------------- Layer B: Codex Rolling Context Compaction ----------------

def _fallback_extract_summary(
    older_messages: list[dict[str, Any]],
    previous_summary: str,
) -> str:
    """Lossless deterministic fallback if LLM compaction call fails or is unavailable."""
    bullets: list[str] = []
    if previous_summary.strip():
        bullets.append(previous_summary.strip())
    for msg in older_messages:
        role_label = "用户" if msg.get("role") == "user" else "Agent"
        snippet = re.sub(r"\s+", " ", str(msg.get("content", "")).strip())
        if snippet:
            bullets.append(f"- **{role_label}**：{snippet[:160]}")
    return "\n".join(bullets[-14:])


def compact_history_if_needed(
    *,
    messages: list[dict[str, Any]],
    existing_checkpoint: dict[str, Any] | None,
    provider_name: str,
    model_name: str,
    force: bool = False,
) -> tuple[dict[str, Any], list[dict[str, Any]], bool]:
    """
    Codex compaction strategy:
    - Preserve the hot window (`HOT_WINDOW_MESSAGES`) verbatim.
    - When uncompacted older messages exceed threshold (or `force=True`),
      compress older turns into a rolling semantic checkpoint.
    Returns: (checkpoint_dict, active_verbatim_messages, did_compact)
    """
    checkpoint = dict(existing_checkpoint or {})
    compacted_upto = int(checkpoint.get("compacted_upto", 0) or 0)
    prev_summary = str(checkpoint.get("summary", "") or "")

    # Guard against stale pointer if messages were shorter
    compacted_upto = max(0, min(compacted_upto, len(messages)))
    uncompacted = messages[compacted_upto:]

    keep_hot = MANUAL_HOT_WINDOW if force else HOT_WINDOW_MESSAGES
    uncompacted_tokens = estimate_messages_tokens(uncompacted, prev_summary)
    needs_auto = (
        len(uncompacted) >= AUTO_COMPACT_MIN_MESSAGES
        or (uncompacted_tokens >= AUTO_COMPACT_TOKEN_THRESHOLD and len(uncompacted) > HOT_WINDOW_MESSAGES)
    )
    can_compact = len(uncompacted) > keep_hot

    if not can_compact or (not force and not needs_auto):
        return (
            {
                "summary": prev_summary,
                "compacted_upto": compacted_upto,
                "compacted_turns": compacted_upto,
            },
            uncompacted,
            False,
        )

    split_idx = len(messages) - keep_hot
    older_slice = messages[compacted_upto:split_idx]
    hot_slice = messages[split_idx:]

    transcript_lines: list[str] = []
    if prev_summary.strip():
        transcript_lines.append(f"[已有压缩记忆]\n{prev_summary.strip()}\n")
    transcript_lines.append("[新增待压缩历史对话]")
    for msg in older_slice:
        who = "User" if msg.get("role") == "user" else "Assistant"
        transcript_lines.append(f"{who}: {str(msg.get('content', '')).strip()[:900]}")
    transcript_text = "\n".join(transcript_lines)

    new_summary = ""
    can_call_llm = (
        settings.APP_ENV != "test"
        and settings.AGENT_RUNTIME == "provider"
        and bool(provider_service.status().get(provider_name, {}).get("configured"))
    )
    if can_call_llm:
        try:
            resolved_provider, resolved_model = provider_service.resolve_model(provider_name, model_name or None)
            chat_model = provider_service.chat_model(resolved_provider, resolved_model, reasoning_effort="low")
            resp = chat_model.invoke(
                [
                    SystemMessage(content=COMPACTION_SYSTEM_PROMPT),
                    HumanMessage(content=transcript_text),
                ]
            )
            new_summary = str(getattr(resp, "content", "") or "").strip()
        except Exception as exc:
            logger.warning("context_compaction_llm_fallback err=%s", exc)

    if not new_summary:
        new_summary = _fallback_extract_summary(older_slice, prev_summary)

    updated_checkpoint = {
        "summary": new_summary,
        "compacted_upto": split_idx,
        "compacted_turns": split_idx,
    }
    return updated_checkpoint, hot_slice, True


def build_context_meta(
    *,
    owner: str,
    messages: list[dict[str, Any]],
    checkpoint: dict[str, Any] | None,
) -> dict[str, Any]:
    cp = checkpoint or {}
    compacted_upto = max(0, min(int(cp.get("compacted_upto", 0) or 0), len(messages)))
    summary = str(cp.get("summary", "") or "")
    active_msgs = messages[compacted_upto:]
    mem_facts = load_user_memory_facts(owner)
    est_tokens = estimate_messages_tokens(active_msgs, summary) + sum(estimate_tokens(f) for f in mem_facts)
    usage_pct = min(100, max(1, int(round((est_tokens / CONTEXT_BUDGET_TOKENS) * 100)))) if messages else 0
    return {
        "estimated_tokens": est_tokens,
        "budget_tokens": CONTEXT_BUDGET_TOKENS,
        "usage_percent": usage_pct,
        "total_messages": len(messages),
        "active_messages": len(active_msgs),
        "compacted_messages": compacted_upto,
        "has_checkpoint": bool(summary),
        "checkpoint_preview": summary[:240],
        "memory_facts_count": len(mem_facts),
        "can_compact": len(active_msgs) > MANUAL_HOT_WINDOW,
    }
