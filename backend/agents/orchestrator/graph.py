from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any, Iterator

from langchain.agents import AgentState, create_agent
from langchain.agents.middleware import (
    ModelCallLimitMiddleware,
    ModelRequest,
    ToolRetryMiddleware,
    dynamic_prompt,
)
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, AIMessageChunk, BaseMessage

from agents.runtime import (
    NativeReasoningCaptureMiddleware,
    build_orchestrator_summarization_middleware,
    get_langgraph_checkpointer,
    get_langgraph_store,
    sync_owner_memory_into_store,
)
from domain.schemas import ProposedMVPlan
from .tools import ORCHESTRATOR_AGENT_TOOLS, OrchestratorRuntimeContext, sanitize_palette


MAX_MODEL_CALLS_PER_TURN = 16
_LIMIT_EXCEEDED_PREFIX = "Model call limits exceeded"

_TOOL_START_LABELS: dict[str, str] = {
    "lookup_song_info": "正在检索曲库、带时间轴歌词与联网乐评...",
    "web_search": "正在实时联网搜索创作背景与曲风资料...",
    "inspect_uploaded_audio_timeline": "正在解析上传音频的精确 BPM 与段落时间轴...",
    "update_creative_blueprint": "正在同步原创 MV 蓝图与时间轴分镜...",
    "offer_quick_options": "正在整理快捷选择项...",
    "read_agent_skill": "正在查阅 Markdown 创作技能...",
    "save_creator_memory": "正在写入创作者长期记忆...",
    "recall_creator_memory": "正在读取历史长期记忆...",
}


class OrchestratorAgentState(AgentState):
    """LangChain 1.2 AgentState extended with native model reasoning capture."""

    reasoning_blocks: list[str]


@dataclass
class OrchestratorRunResult:
    assistant_message: str
    reasoning: str
    tool_traces: list[dict[str, Any]] = field(default_factory=list)
    phase: str = "chatting"
    questions: list[dict[str, Any]] = field(default_factory=list)
    proposed_plan: dict[str, Any] = field(default_factory=dict)
    visible_skills_loaded: list[dict[str, str]] = field(default_factory=list)


@dynamic_prompt
def dynamic_orchestrator_prompt(request: ModelRequest) -> str:
    """
    Cache-friendly static system prompt prefix for LangChain 1.2 `create_agent`.
    IMPORTANT FOR KV-CACHE HIT RATE (85-95%+):
    Keep `messages[0]` (SystemMessage) 100% STATIC across turns and tool loops!
    Never inject mutable `plan_state`, `audio_context`, or live `memory_facts` here —
    those are appended strictly at the tail inside `HumanMessage` so the entire prompt
    prefix stays byte-identical and hits OpenAI / DeepSeek Prompt Caching on every step.
    """
    ctx: OrchestratorRuntimeContext = request.runtime.context
    sections = [ctx.system_prompt]
    if ctx.available_skills_text:
        sections.append("## 可按需查阅的创作技能（调用 `read_agent_skill` 读取）\n" + ctx.available_skills_text)
    if ctx.explicit_skill_block:
        sections.append(ctx.explicit_skill_block)
    return "\n\n".join(sections)


def build_orchestrator_graph(
    *,
    chat_model: BaseChatModel,
    enable_summarization: bool = True,
    max_steps: int = MAX_MODEL_CALLS_PER_TURN,
):
    """
    Build the Sonara Main Orchestrator Agent using the full LangChain 1.2 + LangGraph 1.0 stack:
    - `langchain.agents.create_agent` (compiles to a LangGraph `CompiledStateGraph`)
    - `@dynamic_prompt` + `NativeReasoningCaptureMiddleware` + `SummarizationMiddleware`
      + `ModelCallLimitMiddleware` + `ToolRetryMiddleware`
    - Persistent `SqliteSaver` checkpointer + cross-session `InMemoryStore`
    - `@tool` functions using `ToolRuntime[OrchestratorRuntimeContext]`
    """
    middleware_stack: list[Any] = [
        dynamic_orchestrator_prompt,
        NativeReasoningCaptureMiddleware(),
    ]
    if enable_summarization:
        middleware_stack.append(build_orchestrator_summarization_middleware(chat_model))
    middleware_stack.extend(
        [
            ModelCallLimitMiddleware(run_limit=max_steps, exit_behavior="end"),
            ToolRetryMiddleware(max_retries=2, initial_delay=0.4, max_delay=3.0, on_failure="continue"),
        ]
    )

    return create_agent(
        model=chat_model,
        tools=ORCHESTRATOR_AGENT_TOOLS,
        state_schema=OrchestratorAgentState,
        context_schema=OrchestratorRuntimeContext,
        middleware=middleware_stack,
        checkpointer=get_langgraph_checkpointer(),
        store=get_langgraph_store(),
        name="sonara_orchestrator_agent",
    )


def _assemble_run_result(
    *,
    final_state: dict[str, Any],
    runtime_ctx: OrchestratorRuntimeContext,
    streamed_text_fallback: str = "",
    streamed_reasoning_fallback: str = "",
) -> OrchestratorRunResult:
    all_msgs = list(final_state.get("messages") or [])
    last_human_idx = -1
    for i, m in enumerate(all_msgs):
        if m.type == "human":
            last_human_idx = i
    turn_ai_msgs = [m for m in all_msgs[last_human_idx + 1 :] if isinstance(m, AIMessage)]

    final_chunks: list[str] = []
    reasoning_chunks: list[str] = []
    for idx, msg in enumerate(turn_ai_msgs):
        r_text = str(getattr(msg, "additional_kwargs", {}).get("reasoning") or "").strip()
        if r_text and r_text not in reasoning_chunks:
            reasoning_chunks.append(r_text)
        text = str(msg.content or "").strip()
        if not text or text.startswith(_LIMIT_EXCEEDED_PREFIX):
            continue
        is_last = idx == len(turn_ai_msgs) - 1
        if is_last or len(text) >= 120:
            if text not in final_chunks:
                final_chunks.append(text)

    if not reasoning_chunks:
        for b in final_state.get("reasoning_blocks") or []:
            if str(b).strip() and str(b).strip() not in reasoning_chunks:
                reasoning_chunks.append(str(b).strip())
    if not reasoning_chunks and streamed_reasoning_fallback.strip():
        reasoning_chunks.append(streamed_reasoning_fallback.strip())

    clean_stream_fallback = (
        "" if streamed_text_fallback.strip().startswith(_LIMIT_EXCEEDED_PREFIX) else streamed_text_fallback.strip()
    )
    assistant_message = "\n\n".join(final_chunks).strip() or clean_stream_fallback
    if not assistant_message:
        raise RuntimeError("模型未返回文本内容，请重试或切换其他在线模型")

    validated_plan = ProposedMVPlan.model_validate(
        {
            **runtime_ctx.plan_state,
            "palette": sanitize_palette(runtime_ctx.plan_state.get("palette")),
        }
    )
    has_storyboard = bool(validated_plan.timeline_storyboard or validated_plan.scenes_outline)
    if runtime_ctx.ready_for_approval and has_storyboard and not runtime_ctx.pending_questions:
        phase = "awaiting_confirmation"
    else:
        phase = "chatting"
        if not runtime_ctx.ready_for_approval:
            validated_plan.scenes_outline = []
            validated_plan.timeline_storyboard = []

    return OrchestratorRunResult(
        assistant_message=assistant_message,
        reasoning="\n\n".join(reasoning_chunks).strip(),
        tool_traces=runtime_ctx.tool_traces,
        phase=phase,
        questions=runtime_ctx.pending_questions,
        proposed_plan=validated_plan.model_dump(),
        visible_skills_loaded=runtime_ctx.visible_skills_loaded,
    )


def _build_initial_session_context_note(runtime_ctx: OrchestratorRuntimeContext, store: Any) -> str:
    """
    Build a one-time frozen session preamble attached to the first message of a thread.
    Because it lives in the message log (never mutating SystemMessage), every subsequent
    tool step and follow-up turn gets a 100% prefix KV-cache hit!
    """
    parts: list[str] = []
    if runtime_ctx.audio_context:
        parts.append(f"- 音频状态：{runtime_ctx.audio_context}")

    memory_facts: list[str] = []
    if store is not None:
        for item in store.search(("creator_memory", runtime_ctx.owner or "director"), limit=30):
            fact = str((item.value or {}).get("fact") or "").strip()
            if fact and fact not in memory_facts:
                memory_facts.append(fact)
    if memory_facts:
        parts.append("- 创作者长期记忆：\n" + "\n".join(f"  - {f}" for f in memory_facts))

    compact_plan = {k: v for k, v in (runtime_ctx.plan_state or {}).items() if v not in (None, "", [], {})}
    if compact_plan.get("synced_lyrics_lrc"):
        lrc_lines = [l for l in str(compact_plan["synced_lyrics_lrc"]).splitlines() if l.strip()]
        compact_plan["synced_lyrics_lrc"] = f"<已同步 {len(lrc_lines)} 行带精确 [mm:ss.xxx] 时间码歌词>"
    if compact_plan:
        parts.append(f"- 当前初始设置：{json.dumps(compact_plan, ensure_ascii=False, sort_keys=True)}")

    if runtime_ctx.checkpoint_summary:
        parts.append(
            f"- 早期对话压缩摘要（已压缩前 {runtime_ctx.compacted_upto} 条）：\n{runtime_ctx.checkpoint_summary}"
        )

    if not parts:
        return ""
    return "<session_context>\n" + "\n".join(parts) + "\n</session_context>\n\n"


def _prepare_agent_and_input(
    *,
    chat_model: BaseChatModel,
    lc_messages: list[BaseMessage],
    runtime_ctx: OrchestratorRuntimeContext,
    thread_id: str,
    max_steps: int,
):
    from langchain_core.messages import HumanMessage

    store = get_langgraph_store()
    sync_owner_memory_into_store(runtime_ctx.owner, store)
    agent = build_orchestrator_graph(
        chat_model=chat_model,
        enable_summarization=True,
        max_steps=max_steps,
    )
    config = {
        "configurable": {"thread_id": thread_id},
        # Each create_agent middleware adds graph supersteps, so keep recursion_limit generous
        # and rely on ModelCallLimitMiddleware(run_limit=max_steps) for clean loop termination.
        "recursion_limit": max_steps * 10 + 20,
    }
    existing_snapshot = agent.get_state(config)
    existing_msgs = list((existing_snapshot.values or {}).get("messages") or []) if existing_snapshot else []
    if not existing_msgs:
        # Brand-new thread (Turn 1 or post-/compact): freeze session preamble onto the first HumanMessage
        seeded = list(lc_messages)
        preamble = _build_initial_session_context_note(runtime_ctx, store)
        if preamble and seeded:
            for idx, msg in enumerate(seeded):
                if isinstance(msg, HumanMessage):
                    seeded[idx] = HumanMessage(content=f"{preamble}{msg.content}")
                    break
        input_messages = seeded
    else:
        # Ongoing thread: append ONLY the new HumanMessage at the tail so the entire prefix stays 100% cached!
        latest = lc_messages[-1]
        if isinstance(latest, HumanMessage) and runtime_ctx.audio_file_path:
            # Only append audio upload notice if this audio filename hasn't been mentioned in prior messages yet
            audio_tag = runtime_ctx.audio_context.split("；")[0].strip()
            prior_blob = "\n".join(str(getattr(m, "content", "")) for m in existing_msgs if isinstance(m, HumanMessage))
            if audio_tag and audio_tag not in prior_blob:
                latest = HumanMessage(content=f"<context_update>\n{runtime_ctx.audio_context}\n</context_update>\n\n{latest.content}")
        input_messages = [latest]
    return agent, config, input_messages


def run_orchestrator_agent(
    *,
    chat_model: BaseChatModel,
    lc_messages: list[BaseMessage],
    runtime_ctx: OrchestratorRuntimeContext,
    thread_id: str,
    max_steps: int = MAX_MODEL_CALLS_PER_TURN,
) -> OrchestratorRunResult:
    """Invoke the LangChain 1.2 `create_agent` Orchestrator synchronously (for REST & tests)."""
    agent, config, input_messages = _prepare_agent_and_input(
        chat_model=chat_model,
        lc_messages=lc_messages,
        runtime_ctx=runtime_ctx,
        thread_id=thread_id,
        max_steps=max_steps,
    )
    final_state = agent.invoke(
        {"messages": input_messages, "reasoning_blocks": []},
        config=config,
        context=runtime_ctx,
    )
    return _assemble_run_result(final_state=final_state, runtime_ctx=runtime_ctx)


def stream_orchestrator_agent(
    *,
    chat_model: BaseChatModel,
    lc_messages: list[BaseMessage],
    runtime_ctx: OrchestratorRuntimeContext,
    thread_id: str,
    max_steps: int = MAX_MODEL_CALLS_PER_TURN,
) -> Iterator[dict[str, Any]]:
    """
    True end-to-end LangChain 1.2 + LangGraph 1.0 streaming via `agent.stream(..., stream_mode=['messages', 'updates'])`.
    Yields live SSE-ready events:
      - `reasoning_delta`: native DeepSeek/OpenAI thinking tokens in real time
      - `tool_start`: live tool invocation announcement (web_search, lookup_song_info, etc.)
      - `tool_end`: completed tool trace with real verified result
      - `text_delta` / `text_reset`: live Markdown response tokens
      - `result`: final assembled `OrchestratorRunResult`
    """
    agent, config, input_messages = _prepare_agent_and_input(
        chat_model=chat_model,
        lc_messages=lc_messages,
        runtime_ctx=runtime_ctx,
        thread_id=thread_id,
        max_steps=max_steps,
    )

    emitted_traces = 0
    seen_tool_calls: set[str] = set()
    step_text_buf = ""
    all_streamed_text = ""
    all_streamed_reasoning = ""
    had_reasoning_in_step = False

    for mode, chunk in agent.stream(
        {"messages": input_messages, "reasoning_blocks": []},
        config=config,
        context=runtime_ctx,
        stream_mode=["messages", "updates"],
    ):
        if mode == "messages":
            msg_chunk, metadata = chunk
            if not isinstance(msg_chunk, (AIMessageChunk, AIMessage)):
                continue
            node = str((metadata or {}).get("langgraph_node") or "")
            if node and node not in {"model", "agent"}:
                continue

            r_delta = str(getattr(msg_chunk, "additional_kwargs", {}).get("reasoning") or "")
            if r_delta:
                if not had_reasoning_in_step and all_streamed_reasoning:
                    all_streamed_reasoning += "\n\n"
                    yield {"event": "reasoning_delta", "delta": "\n\n"}
                had_reasoning_in_step = True
                all_streamed_reasoning += r_delta
                yield {"event": "reasoning_delta", "delta": r_delta}

            for tc in getattr(msg_chunk, "tool_call_chunks", None) or []:
                tc_name = str(tc.get("name") or "").strip()
                tc_id = str(tc.get("id") or f"{tc_name}_{tc.get('index', 0)}")
                if tc_name and tc_id not in seen_tool_calls:
                    seen_tool_calls.add(tc_id)
                    if step_text_buf and len(step_text_buf.strip()) < 120:
                        # Drop brief pre-tool filler ("我查一下...") so final streamed Markdown stays clean
                        step_text_buf = ""
                        yield {"event": "text_reset"}
                    elif step_text_buf:
                        step_text_buf += "\n\n"
                        yield {"event": "text_delta", "delta": "\n\n"}
                    yield {
                        "event": "tool_start",
                        "tool": tc_name,
                        "label": _TOOL_START_LABELS.get(tc_name, f"正在调用工具 {tc_name}..."),
                    }

            t_delta = str(msg_chunk.content or "")
            if t_delta and not t_delta.startswith(_LIMIT_EXCEEDED_PREFIX):
                step_text_buf += t_delta
                all_streamed_text += t_delta
                yield {"event": "text_delta", "delta": t_delta}

        elif mode == "updates":
            if isinstance(chunk, dict):
                if "model" in chunk or "agent" in chunk:
                    had_reasoning_in_step = False
                if "tools" in chunk:
                    while emitted_traces < len(runtime_ctx.tool_traces):
                        trace = runtime_ctx.tool_traces[emitted_traces]
                        emitted_traces += 1
                        yield {"event": "tool_end", "trace": trace}

    # Flush any remaining traces
    while emitted_traces < len(runtime_ctx.tool_traces):
        trace = runtime_ctx.tool_traces[emitted_traces]
        emitted_traces += 1
        yield {"event": "tool_end", "trace": trace}

    snapshot = agent.get_state(config)
    final_state = dict(snapshot.values or {}) if snapshot else {}
    # If ModelCallLimitMiddleware ended the run before a final text reply, synthesize one gracefully without tools
    all_msgs = list(final_state.get("messages") or [])
    if all_msgs and isinstance(all_msgs[-1], AIMessage) and str(all_msgs[-1].content or "").startswith(_LIMIT_EXCEEDED_PREFIX):
        trimmed_msgs = [
            m
            for m in all_msgs
            if not (isinstance(m, AIMessage) and str(m.content or "").startswith(_LIMIT_EXCEEDED_PREFIX))
        ]
        from langchain_core.messages import HumanMessage, SystemMessage

        synth_msgs = [
            SystemMessage(content=runtime_ctx.system_prompt),
            *trimmed_msgs[-12:],
            HumanMessage(content="请基于上面已经检索到的所有信息，停止继续调用工具，直接用清晰自然的中文 Markdown 向创作者给出完整回复。"),
        ]
        synth_text = ""
        for chunk in chat_model.stream(synth_msgs):
            delta = str(getattr(chunk, "content", "") or "")
            if delta:
                synth_text += delta
                yield {"event": "text_delta", "delta": delta}
        if synth_text.strip():
            all_streamed_text = synth_text.strip()
            final_state = {**final_state, "messages": [*trimmed_msgs, AIMessage(content=synth_text.strip())]}

    result = _assemble_run_result(
        final_state=final_state,
        runtime_ctx=runtime_ctx,
        streamed_text_fallback=all_streamed_text,
        streamed_reasoning_fallback=all_streamed_reasoning,
    )
    yield {"event": "result", "result": result}
