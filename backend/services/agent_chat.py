from __future__ import annotations

import json
import logging
import re
import time
from datetime import datetime, timezone
from typing import Any, Iterator
from uuid import UUID, uuid4

from fastapi import HTTPException
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, HumanMessage
from sqlalchemy import select
from sqlalchemy.orm import Session

from agents.orchestrator import OrchestratorRuntimeContext, run_orchestrator_agent, stream_orchestrator_agent
from config.settings import settings
from domain.schemas import (
    AgentMessageCreate,
    AgentSession,
    AgentSessionCreate,
    MVJob,
    MVJobCreate,
    ProposedMVPlan,
    StyleMotionConfig,
    StyleProfileCreate,
    StyleTypography,
)
from infrastructure.providers.registry import current_provider_owner, provider_service
from models.agent_session import AgentSessionModel
from models.base import SessionLocal
from repositories.agent_session import AgentSessionRepository
from services.agent_memory import (
    append_user_memory_facts,
    build_context_meta,
    compact_history_if_needed,
    format_user_memory_block,
)
from services.agent_run_manager import AgentRunRecord, agent_run_manager, format_sse_frame
from services.jobs import create_job
from services.uploads import get_upload, upload_abs_path
from skills.registry import skill_registry


logger = logging.getLogger("mvfactory.agent.chat")

SLASH_TOKEN_RE = re.compile(r"(?:^|\s)/([a-zA-Z0-9_\-]{1,64})")
CHECKPOINT_KEY = "_context_checkpoint"

ORCHESTRATOR_SYSTEM_PROMPT = """你是 **Sonara**，一位真正懂音乐、懂电影视听语言、也懂代码生成视觉艺术的 AI MV 导演与主控调度 Agent。

你的创作必须遵循清晰的 **三阶段导演工作流**，且所有视觉、排版、镜头与转场全部从零原创推理（严禁套用任何固定模板）：

### 第一阶段：深挖资料 → 先澄清歌曲的「意境与完整故事」
- 只要用户提到一首歌但还没查证过，**第一时间调用 `lookup_song_info`（同步查原唱、词曲、总时长、带精确 `[mm:ss.xxx]` 时间轴的完整歌词与联网乐评），必要时用 `web_search` 补查歌曲真实的曲风编曲、创作背景与 MV 故事**。
- 严禁只凭歌名瞎猜慢歌或苦情——必须结合真实歌词与联网查到的真实编曲气质，梳理出**这首歌讲了一个怎样的完整故事、它的核心意境与情绪反差在哪里**。
- **在故事与意境未和用户澄清确认前，绝对不要抢跑写分镜！** 第一轮先聚焦呈现你对歌曲原唱/曲风/完整故事与核心意境的解读，提出你设想的叙事视角与意境方向，调用 `update_creative_blueprint` 记录歌曲故事（此时 `story_confirmed=false`，不要填 `timeline_storyboard`），先请用户确认或微调故事与意境（可用 `offer_quick_options` 给出 1~2 个精炼方向选项帮用户快速表态）。

### 第二阶段：基于确认的故事，把「分镜 / 转场 / 关键帧」全部精确卡在时间轴上
- 当用户确认了歌曲意境与故事方向（或明确让你直接出时间轴分镜）后，推进到时间轴分镜设计：
  - 若用户已上传音频文件，先调用 `inspect_uploaded_audio_timeline` 获取真实 BPM、段落起止时间码与重拍点；若尚未上传音频，严格依据 `lookup_song_info` 获取的真实 `[mm:ss.xxx]` 歌词时间轴与全曲总时长（如 `00:00.0 → 04:11.2`）精确卡点，绝不因未传音频而卡住。
  - 调用 `update_creative_blueprint` 写入完整的 `timeline_storyboard`（设 `story_confirmed=true`、`ready_for_approval=true`）：
    - **每一幕必须连续覆盖全曲时间轴**（精确 `start_sec` → `end_sec`，如 `00:00.0 - 00:18.5`、`00:18.5 - 00:41.4`…）；
    - **每一幕必须包含精确卡在时间点上的关键帧 `keyframes`**（给出精确 `time_sec` / `timecode`、对应的卡点歌词或重拍 `lyric_cue`、以及该瞬间发生的画面定格/视觉转折 `visual_moment`）；
    - **每一幕必须明确卡在时间点上的入场/出场转场**（`transition_in` / `transition_out` 写明在几分几秒以什么原创视觉手法切入/过渡），以及本幕原创运镜 `camera_motion` 与原创动态歌词排版 `lyric_design`。

### 第三阶段：把完整时间轴分镜交给用户「最后澄清与微调」，批准后再执行
- 写完时间轴分镜后，用清晰易读的时间轴结构向创作者完整呈现每一幕的时间码、关键帧卡点与转场安排，**主动请创作者做最后澄清确认**（任何一秒的画面意象、关键帧卡点、转场手法或色彩节奏都可继续修改）。
- 创作者最后澄清满意并点击批准后，系统将自动把这套精确时间轴分镜交给下游专业子 Agent（音频解析 → 导演细化 → 可选生图 → 原创 Remotion 代码编写 → 审片渲染）落地成片。

交流风格与工程纪律：
- 像顶尖导演搭档一样真诚、有洞察、说人话，绝不在回复中暴露内部字段名、代号或隐藏技能名。
- 发现创作者稳定的长期偏好时调用 `save_creator_memory` 记住；需要参考某项专业 `.md` 技能时调用 `read_agent_skill`。
- 输出标准、成对闭合的 Markdown。
"""


def _extract_slash_skills(text: str, explicit: list[str] | None = None) -> list[str]:
    result: list[str] = []
    for raw in explicit or []:
        clean = raw.strip().lstrip("/")
        if clean and not skill_registry.is_hidden(clean) and clean not in result:
            result.append(clean)
    for match in SLASH_TOKEN_RE.finditer(text or ""):
        token = match.group(1).strip()
        if (
            token
            and skill_registry.get(token) is not None
            and not skill_registry.is_hidden(token)
            and token not in result
        ):
            result.append(token)
    return result


def _filter_visible_messages(raw_messages: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    sanitized: list[dict[str, Any]] = []
    for raw in raw_messages or []:
        msg = dict(raw)
        if "skills" in msg and isinstance(msg["skills"], list):
            msg["skills"] = [s for s in msg["skills"] if not skill_registry.is_hidden(str(s))]
        if "skills_loaded" in msg and isinstance(msg["skills_loaded"], list):
            msg["skills_loaded"] = [
                item
                for item in msg["skills_loaded"]
                if not skill_registry.is_hidden(str(item.get("skill", "")))
            ]
        sanitized.append(msg)
    return sanitized


def _split_plan_and_checkpoint(raw_plan: dict[str, Any] | None) -> tuple[dict[str, Any], dict[str, Any]]:
    copied = dict(raw_plan or {})
    checkpoint = copied.pop(CHECKPOINT_KEY, None)
    return copied, dict(checkpoint) if isinstance(checkpoint, dict) else {}


def _to_public(record: AgentSessionModel) -> AgentSession:
    clean_plan, checkpoint = _split_plan_and_checkpoint(record.proposed_plan)
    visible_messages = _filter_visible_messages(record.messages)
    ctx_meta = build_context_meta(
        owner=record.owner,
        messages=visible_messages,
        checkpoint=checkpoint,
    )
    return AgentSession(
        id=UUID(record.id),
        title=record.title,
        phase=record.phase,
        audio_upload_id=UUID(record.audio_upload_id) if record.audio_upload_id else None,
        lyrics_text=record.lyrics_text,
        selected_skills=[s for s in (record.selected_skills or []) if not skill_registry.is_hidden(str(s))],
        provider_name=record.provider_name,
        model_name=record.model_name,
        review_provider_name=record.review_provider_name,
        review_model_name=record.review_model_name,
        image_model_name=record.image_model_name,
        messages=visible_messages,
        pending_questions=list(record.pending_questions or []),
        proposed_plan=clean_plan,
        context_meta=ctx_meta,
        active_run=agent_run_manager.get_active_summary(record.id, owner=record.owner),
        skills_loaded=[
            item
            for item in (record.skills_loaded or [])
            if not skill_registry.is_hidden(str(item.get("skill", "")))
        ],
        launched_job_id=UUID(record.launched_job_id) if record.launched_job_id else None,
        created_at=record.created_at,
        updated_at=record.updated_at,
    )


def _build_conversation_messages(
    *,
    active_history: list[dict[str, Any]],
) -> list[Any]:
    """Build lossless LangChain message history (system prompt is injected by @dynamic_prompt middleware)."""
    lc_messages: list[Any] = []
    for msg in active_history:
        role = msg.get("role")
        content = str(msg.get("content", "")).strip()
        if role == "assistant":
            parts = [content] if content else []
            prev_questions = msg.get("questions") or []
            if prev_questions:
                q_lines = ["\n[上一轮展示给用户的快捷选项]"]
                for idx, q in enumerate(prev_questions, start=1):
                    q_text = str(q.get("question", "")).strip()
                    opts = [str(o) for o in (q.get("options") or [])]
                    q_lines.append(f"{idx}. {q_text}" + (f"（选项：{' / '.join(opts)}）" if opts else ""))
                parts.append("\n".join(q_lines))
            lc_messages.append(AIMessage(content="\n".join(parts)))
        else:
            skills_used = [s for s in (msg.get("skills") or []) if not skill_registry.is_hidden(str(s))]
            prefix = f"[挂载技能: {', '.join('/' + s for s in skills_used)}]\n" if skills_used else ""
            lc_messages.append(HumanMessage(content=f"{prefix}{content}"))
    return lc_messages


def _build_orchestrator_chat_model(
    *,
    provider_name: str,
    model_name: str,
    reasoning_effort: str = "high",
) -> BaseChatModel:
    """Resolve and build the LangChain BaseChatModel for the Orchestrator graph."""
    resolved_provider, resolved_model = provider_service.resolve_model(provider_name, model_name or None)
    return provider_service.chat_model(
        resolved_provider,
        resolved_model,
        reasoning_effort=reasoning_effort,
    )


def _invoke_conversational_director(
    *,
    session_id: str,
    owner: str,
    messages: list[dict[str, Any]],
    selected_skills: list[str],
    existing_plan: dict[str, Any],
    existing_checkpoint: dict[str, Any] | None,
    provider_name: str,
    model_name: str,
    reasoning_effort: str = "high",
    audio_attached: bool,
    audio_context: str = "",
    audio_file_path: str = "",
    lyrics_text: str = "",
) -> tuple[dict[str, Any], list[dict[str, str]], float, dict[str, Any]]:
    """Run one turn of the LangChain 1.2 `create_agent` + LangGraph `SqliteSaver` Orchestrator Agent."""
    t0 = time.perf_counter()
    chat_model, lc_messages, runtime_ctx, thread_id, checkpoint = _prepare_director_invocation(
        session_id=session_id,
        owner=owner,
        messages=messages,
        selected_skills=selected_skills,
        existing_plan=existing_plan,
        existing_checkpoint=existing_checkpoint,
        provider_name=provider_name,
        model_name=model_name,
        reasoning_effort=reasoning_effort,
        audio_attached=audio_attached,
        audio_context=audio_context,
        audio_file_path=audio_file_path,
        lyrics_text=lyrics_text,
    )

    try:
        run_result = run_orchestrator_agent(
            chat_model=chat_model,
            lc_messages=lc_messages,
            runtime_ctx=runtime_ctx,
            thread_id=thread_id,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("orchestrator_llm_failed provider=%s model=%s", provider_name, model_name)
        raise HTTPException(
            status_code=502,
            detail=f"模型调用失败（{provider_name}/{model_name or 'default'}）：{exc}",
        ) from exc

    duration_sec = round(max(0.1, time.perf_counter() - t0), 1)
    turn_payload = {
        "assistant_message": run_result.assistant_message,
        "reasoning": run_result.reasoning,
        "tool_traces": run_result.tool_traces,
        "phase": run_result.phase,
        "questions": run_result.questions,
        "proposed_plan": run_result.proposed_plan,
    }
    return turn_payload, run_result.visible_skills_loaded, duration_sec, checkpoint


def _build_audio_context(db: Session, owner: str, audio_upload_id: str | None, lyrics_text: str) -> tuple[str, str]:
    parts: list[str] = []
    abs_path = ""
    if audio_upload_id:
        try:
            audio = get_upload(db, audio_upload_id, owner)
            parts.append(f"已上传音频文件「{audio.filename}」（可调用 inspect_uploaded_audio_timeline 获取精确 BPM/段落时间轴）")
            abs_path = str(upload_abs_path(audio))
        except Exception:
            parts.append("已上传音频")
    else:
        parts.append("暂未上传音频（可先依据带时间码歌词与歌曲总时长完成故事澄清与时间轴分镜）")
    if lyrics_text.strip():
        parts.append(f"用户附带歌词：\n{lyrics_text[:1200]}")
    return "；".join(parts), abs_path


def create_agent_session(db: Session, owner: str, payload: AgentSessionCreate) -> AgentSession:
    if payload.audio_upload_id is not None:
        audio = get_upload(db, str(payload.audio_upload_id), owner)
        if audio.kind != "audio":
            raise HTTPException(status_code=422, detail="所选文件不是音频格式")

    skills = _extract_slash_skills(payload.prompt, payload.selected_skills)
    now = datetime.now(timezone.utc).isoformat()
    initial_messages = [{"role": "user", "content": payload.prompt.strip(), "ts": now, "skills": skills}]
    seed_plan = {
        "aspect_ratio": payload.aspect_ratio,
        "render_mode": payload.render_mode,
        "fps": 30,
    }
    audio_ctx, audio_abs_path = _build_audio_context(
        db, owner, str(payload.audio_upload_id) if payload.audio_upload_id else None, payload.lyrics_text
    )
    session_id = str(uuid4())
    turn, loaded, duration_sec, checkpoint = _invoke_conversational_director(
        session_id=session_id,
        owner=owner,
        messages=initial_messages,
        selected_skills=skills,
        existing_plan=seed_plan,
        existing_checkpoint=None,
        provider_name=payload.provider_name,
        model_name=payload.model_name,
        reasoning_effort=payload.reasoning_effort,
        audio_attached=payload.audio_upload_id is not None,
        audio_context=audio_ctx,
        audio_file_path=audio_abs_path,
        lyrics_text=payload.lyrics_text,
    )
    initial_messages.append(
        {
            "role": "assistant",
            "content": turn["assistant_message"],
            "ts": datetime.now(timezone.utc).isoformat(),
            "phase": turn["phase"],
            "reasoning": turn["reasoning"],
            "tool_traces": turn["tool_traces"],
            "thinking_duration_sec": duration_sec,
            "questions": turn["questions"],
            "skills_loaded": loaded,
        }
    )

    stored_plan = dict(turn["proposed_plan"])
    if checkpoint.get("summary"):
        stored_plan[CHECKPOINT_KEY] = checkpoint

    short_title = re.sub(r"/[a-zA-Z0-9_\-]+", "", payload.prompt).strip()[:28] or "新对话"
    record = AgentSessionModel(
        id=session_id,
        owner=owner,
        title=short_title,
        phase=turn["phase"],
        audio_upload_id=str(payload.audio_upload_id) if payload.audio_upload_id else None,
        lyrics_text=payload.lyrics_text,
        selected_skills=skills,
        provider_name=payload.provider_name or settings.DEFAULT_MODEL_PROVIDER,
        model_name=payload.model_name.strip(),
        review_provider_name=payload.review_provider_name or settings.REVIEW_MODEL_PROVIDER,
        review_model_name=payload.review_model_name.strip(),
        image_model_name=payload.image_model_name.strip() or settings.GPT_IMAGE_MODEL,
        messages=initial_messages,
        pending_questions=turn["questions"],
        proposed_plan=stored_plan,
        skills_loaded=loaded,
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return _to_public(record)


def reply_agent_session(db: Session, owner: str, session_id: str, payload: AgentMessageCreate) -> AgentSession:
    if payload.content.strip().lower() == "/compact":
        return compact_agent_session(db, owner, session_id)

    record = _get_session_record(db, owner, session_id)
    if payload.audio_upload_id is not None:
        audio = get_upload(db, str(payload.audio_upload_id), owner)
        if audio.kind != "audio":
            raise HTTPException(status_code=422, detail="所选文件不是音频格式")
        record.audio_upload_id = audio.id
    if payload.lyrics_text is not None:
        record.lyrics_text = payload.lyrics_text
    if payload.provider_name:
        record.provider_name = payload.provider_name
    if payload.model_name:
        record.model_name = payload.model_name.strip()

    merged_skills = _extract_slash_skills(
        payload.content,
        list(record.selected_skills or []) + list(payload.selected_skills or []),
    )
    record.selected_skills = merged_skills

    messages = list(record.messages or [])
    messages.append(
        {
            "role": "user",
            "content": payload.content.strip(),
            "ts": datetime.now(timezone.utc).isoformat(),
            "skills": merged_skills,
        }
    )

    clean_plan, existing_cp = _split_plan_and_checkpoint(record.proposed_plan)
    audio_ctx, audio_abs_path = _build_audio_context(
        db, owner, record.audio_upload_id, record.lyrics_text or ""
    )
    turn, loaded, duration_sec, next_cp = _invoke_conversational_director(
        session_id=record.id,
        owner=owner,
        messages=messages,
        selected_skills=merged_skills,
        existing_plan=clean_plan,
        existing_checkpoint=existing_cp,
        provider_name=record.provider_name,
        model_name=record.model_name,
        reasoning_effort=payload.reasoning_effort or "high",
        audio_attached=bool(record.audio_upload_id),
        audio_context=audio_ctx,
        audio_file_path=audio_abs_path,
        lyrics_text=record.lyrics_text or "",
    )

    messages.append(
        {
            "role": "assistant",
            "content": turn["assistant_message"],
            "ts": datetime.now(timezone.utc).isoformat(),
            "phase": turn["phase"],
            "reasoning": turn["reasoning"],
            "tool_traces": turn["tool_traces"],
            "thinking_duration_sec": duration_sec,
            "questions": turn["questions"],
            "skills_loaded": loaded,
        }
    )

    stored_plan = dict(turn["proposed_plan"])
    if next_cp.get("summary"):
        stored_plan[CHECKPOINT_KEY] = next_cp

    record.messages = messages
    record.phase = turn["phase"]
    record.pending_questions = turn["questions"]
    record.proposed_plan = stored_plan
    record.skills_loaded = loaded
    db.commit()
    db.refresh(record)
    return _to_public(record)


def _sse_frame(event: str, data: Any) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False, default=str)}\n\n"


def _prepare_director_invocation(
    *,
    session_id: str,
    owner: str,
    messages: list[dict[str, Any]],
    selected_skills: list[str],
    existing_plan: dict[str, Any],
    existing_checkpoint: dict[str, Any] | None,
    provider_name: str,
    model_name: str,
    reasoning_effort: str,
    audio_attached: bool,
    audio_context: str,
    audio_file_path: str = "",
    lyrics_text: str = "",
):
    internal_drivers = [name for name in ("grill-me", "superpowers") if skill_registry.get(name)]
    skill_block, all_loaded = skill_registry.load_skills_for_agent(
        agent_role="dialogue_director",
        categories={"dialogue"},
        explicit_names=internal_drivers,
        user_invoked_skills=selected_skills,
    )
    visible_loaded = [
        item for item in all_loaded if (entry := skill_registry.get(item["skill"])) is not None and not entry.hidden
    ]
    available_visible_skills = [
        f"- `/{s['name']}` ({s['category']}): {s['description']}"
        for s in skill_registry.list_public(include_hidden=False)
        if s.get("enabled")
    ]

    if not provider_service.is_configured(provider_name, owner=owner) and settings.APP_ENV != "test":
        raise HTTPException(
            status_code=503,
            detail=f"当前模型渠道 ({provider_name}) 尚未配置 API Key，请前往「厂商模型」添加你的 API Key 或切换其他已连通模型",
        )
    current_provider_owner.set(owner)

    checkpoint, active_history, did_compact = compact_history_if_needed(
        messages=messages,
        existing_checkpoint=existing_checkpoint,
        provider_name=provider_name,
        model_name=model_name,
        force=False,
    )
    if did_compact:
        logger.info("auto_compacted_context owner=%s compacted_upto=%s", owner, checkpoint.get("compacted_upto"))

    compacted_upto = int(checkpoint.get("compacted_upto", 0) or 0)
    compacted_summary = str(checkpoint.get("summary", "") or "").strip()
    thread_id = f"sonara_session:{session_id}:c{compacted_upto}"

    lc_messages = _build_conversation_messages(active_history=active_history)
    runtime_ctx = OrchestratorRuntimeContext(
        owner=owner,
        system_prompt=ORCHESTRATOR_SYSTEM_PROMPT,
        audio_context=audio_context or ("已上传音频" if audio_attached else "暂未上传音频（不影响先聊故事与按真实 LRC 时间轴写分镜）"),
        audio_file_path=audio_file_path,
        lyrics_text=lyrics_text,
        available_skills_text="\n".join(available_visible_skills),
        checkpoint_summary=compacted_summary,
        compacted_upto=compacted_upto,
        explicit_skill_block=skill_block.strip(),
        plan_state=dict(existing_plan or {}),
        visible_skills_loaded=list(visible_loaded),
    )
    chat_model = _build_orchestrator_chat_model(
        provider_name=provider_name,
        model_name=model_name,
        reasoning_effort=reasoning_effort,
    )
    return chat_model, lc_messages, runtime_ctx, thread_id, checkpoint


def create_agent_session_stream(owner: str, payload: AgentSessionCreate) -> Iterator[str]:
    """
    Start a detached background Agent run for a brand-new session and attach an SSE subscriber.
    The session + user message are persisted to SQLite IMMEDIATELY before the background thread starts,
    so refreshing the page or switching tabs NEVER interrupts execution or loses the session.
    """
    with SessionLocal() as db:
        if payload.audio_upload_id is not None:
            audio = get_upload(db, str(payload.audio_upload_id), owner)
            if audio.kind != "audio":
                raise HTTPException(status_code=422, detail="所选文件不是音频格式")

        skills = _extract_slash_skills(payload.prompt, payload.selected_skills)
        now = datetime.now(timezone.utc).isoformat()
        initial_messages: list[dict[str, Any]] = [
            {"role": "user", "content": payload.prompt.strip(), "ts": now, "skills": skills}
        ]
        seed_plan = {
            "aspect_ratio": payload.aspect_ratio,
            "render_mode": payload.render_mode,
            "fps": 30,
        }
        audio_ctx, audio_abs_path = _build_audio_context(
            db, owner, str(payload.audio_upload_id) if payload.audio_upload_id else None, payload.lyrics_text
        )
        session_id = str(uuid4())
        short_title = re.sub(r"/[a-zA-Z0-9_\-]+", "", payload.prompt).strip()[:28] or "新对话"
        resolved_provider = payload.provider_name or settings.DEFAULT_MODEL_PROVIDER
        resolved_model = payload.model_name.strip()

        record = AgentSessionModel(
            id=session_id,
            owner=owner,
            title=short_title,
            phase="chatting",
            audio_upload_id=str(payload.audio_upload_id) if payload.audio_upload_id else None,
            lyrics_text=payload.lyrics_text,
            selected_skills=skills,
            provider_name=resolved_provider,
            model_name=resolved_model,
            review_provider_name=payload.review_provider_name or settings.REVIEW_MODEL_PROVIDER,
            review_model_name=payload.review_model_name.strip(),
            image_model_name=payload.image_model_name.strip() or settings.GPT_IMAGE_MODEL,
            messages=initial_messages,
            pending_questions=[],
            proposed_plan=seed_plan,
            skills_loaded=[],
        )
        db.add(record)
        db.commit()
        db.refresh(record)
        seed_public = _to_public(record).model_dump(mode="json")

    def _worker(run_rec: AgentRunRecord) -> None:
        t0 = time.perf_counter()
        try:
            # Emit session + run metadata IMMEDIATELY so client persists session_id within milliseconds
            run_rec.push_event("meta", {"session_id": session_id, "run_id": run_rec.run_id, "model_name": resolved_model})
            seed_with_run = dict(seed_public)
            seed_with_run["active_run"] = run_rec.public_summary()
            run_rec.push_event("session", {"session": seed_with_run})

            chat_model, lc_messages, runtime_ctx, thread_id, checkpoint = _prepare_director_invocation(
                session_id=session_id,
                owner=owner,
                messages=initial_messages,
                selected_skills=skills,
                existing_plan=seed_plan,
                existing_checkpoint=None,
                provider_name=resolved_provider,
                model_name=resolved_model,
                reasoning_effort=payload.reasoning_effort,
                audio_attached=payload.audio_upload_id is not None,
                audio_context=audio_ctx,
                audio_file_path=audio_abs_path,
                lyrics_text=payload.lyrics_text,
            )

            final_result = None
            for evt in stream_orchestrator_agent(
                chat_model=chat_model,
                lc_messages=lc_messages,
                runtime_ctx=runtime_ctx,
                thread_id=thread_id,
            ):
                kind = evt.get("event")
                if kind == "result":
                    final_result = evt["result"]
                else:
                    run_rec.push_event(str(kind), {k: v for k, v in evt.items() if k != "event"})

            if final_result is None:
                raise RuntimeError("智能体流意外结束，未产出回复")

            duration_sec = round(max(0.1, time.perf_counter() - t0), 1)
            with SessionLocal() as write_db:
                rec = AgentSessionRepository(write_db).get_by_id(session_id)
                if rec is None:
                    run_rec.push_event("error", {"detail": "会话已被删除"})
                    return
                msgs = list(rec.messages or [])
                msgs.append(
                    {
                        "role": "assistant",
                        "content": final_result.assistant_message,
                        "ts": datetime.now(timezone.utc).isoformat(),
                        "phase": final_result.phase,
                        "reasoning": final_result.reasoning,
                        "tool_traces": final_result.tool_traces,
                        "thinking_duration_sec": duration_sec,
                        "questions": final_result.questions,
                        "skills_loaded": final_result.visible_skills_loaded,
                    }
                )
                stored_plan = dict(final_result.proposed_plan)
                if checkpoint.get("summary"):
                    stored_plan[CHECKPOINT_KEY] = checkpoint
                rec.messages = msgs
                rec.phase = final_result.phase
                rec.pending_questions = final_result.questions
                rec.proposed_plan = stored_plan
                rec.skills_loaded = final_result.visible_skills_loaded
                write_db.commit()
                write_db.refresh(rec)
                public_session = _to_public(rec).model_dump(mode="json")
                public_session["active_run"] = None
            run_rec.push_event("done", {"session": public_session})
        except HTTPException as exc:
            run_rec.push_event("error", {"detail": exc.detail})
        except Exception as exc:
            logger.exception("create_session_stream_failed provider=%s model=%s", resolved_provider, resolved_model)
            run_rec.push_event("error", {"detail": f"模型流式调用失败：{exc}"})

    try:
        run_rec = agent_run_manager.start_run(
            session_id=session_id,
            owner=owner,
            title=short_title,
            model_name=resolved_model,
            worker_fn=_worker,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    return agent_run_manager.subscribe_sse(session_id, owner, run_id=run_rec.run_id)


def reply_agent_session_stream(
    owner: str,
    session_id: str,
    payload: AgentMessageCreate,
) -> Iterator[str]:
    """
    Start a detached background Agent run for a follow-up message and attach an SSE subscriber.
    The user message is committed immediately so page refreshes / tab switches never lose context.
    """
    if payload.content.strip().lower() == "/compact":
        with SessionLocal() as db:
            compacted = compact_agent_session(db, owner, session_id)
            session_dump = compacted.model_dump(mode="json")

        def _compact_only() -> Iterator[str]:
            yield format_sse_frame("done", {"session": session_dump})

        return _compact_only()

    if agent_run_manager.get_active_run(session_id, owner=owner) is not None:
        raise HTTPException(status_code=409, detail="该会话正在后台思考输出中，请稍候或先切换到其他会话")

    with SessionLocal() as db:
        record = _get_session_record(db, owner, session_id)
        if payload.audio_upload_id is not None:
            audio = get_upload(db, str(payload.audio_upload_id), owner)
            if audio.kind != "audio":
                raise HTTPException(status_code=422, detail="所选文件不是音频格式")
            record.audio_upload_id = audio.id
        if payload.lyrics_text is not None:
            record.lyrics_text = payload.lyrics_text
        if payload.provider_name:
            record.provider_name = payload.provider_name
        if payload.model_name:
            record.model_name = payload.model_name.strip()

        merged_skills = _extract_slash_skills(
            payload.content,
            list(record.selected_skills or []) + list(payload.selected_skills or []),
        )
        record.selected_skills = merged_skills

        messages = list(record.messages or [])
        messages.append(
            {
                "role": "user",
                "content": payload.content.strip(),
                "ts": datetime.now(timezone.utc).isoformat(),
                "skills": merged_skills,
            }
        )
        record.messages = messages
        record.pending_questions = []
        db.commit()
        db.refresh(record)

        clean_plan, existing_cp = _split_plan_and_checkpoint(record.proposed_plan)
        audio_ctx, audio_abs_path = _build_audio_context(db, owner, record.audio_upload_id, record.lyrics_text or "")
        snapshot_title = record.title
        snapshot_provider = record.provider_name
        snapshot_model = record.model_name
        snapshot_audio_attached = bool(record.audio_upload_id)
        snapshot_lyrics = record.lyrics_text or ""
        seed_public = _to_public(record).model_dump(mode="json")

    def _worker(run_rec: AgentRunRecord) -> None:
        t0 = time.perf_counter()
        try:
            # Emit session + run metadata IMMEDIATELY so client syncs active_run within milliseconds
            run_rec.push_event("meta", {"session_id": session_id, "run_id": run_rec.run_id, "model_name": snapshot_model})
            seed_with_run = dict(seed_public)
            seed_with_run["active_run"] = run_rec.public_summary()
            run_rec.push_event("session", {"session": seed_with_run})

            chat_model, lc_messages, runtime_ctx, thread_id, next_cp = _prepare_director_invocation(
                session_id=session_id,
                owner=owner,
                messages=messages,
                selected_skills=merged_skills,
                existing_plan=clean_plan,
                existing_checkpoint=existing_cp,
                provider_name=snapshot_provider,
                model_name=snapshot_model,
                reasoning_effort=payload.reasoning_effort or "high",
                audio_attached=snapshot_audio_attached,
                audio_context=audio_ctx,
                audio_file_path=audio_abs_path,
                lyrics_text=snapshot_lyrics,
            )

            final_result = None
            for evt in stream_orchestrator_agent(
                chat_model=chat_model,
                lc_messages=lc_messages,
                runtime_ctx=runtime_ctx,
                thread_id=thread_id,
            ):
                kind = evt.get("event")
                if kind == "result":
                    final_result = evt["result"]
                else:
                    run_rec.push_event(str(kind), {k: v for k, v in evt.items() if k != "event"})

            if final_result is None:
                raise RuntimeError("智能体流意外结束，未产出回复")

            duration_sec = round(max(0.1, time.perf_counter() - t0), 1)
            with SessionLocal() as write_db:
                rec = AgentSessionRepository(write_db).get_by_id(session_id)
                if rec is None:
                    run_rec.push_event("error", {"detail": "会话已被删除"})
                    return
                msgs = list(rec.messages or [])
                msgs.append(
                    {
                        "role": "assistant",
                        "content": final_result.assistant_message,
                        "ts": datetime.now(timezone.utc).isoformat(),
                        "phase": final_result.phase,
                        "reasoning": final_result.reasoning,
                        "tool_traces": final_result.tool_traces,
                        "thinking_duration_sec": duration_sec,
                        "questions": final_result.questions,
                        "skills_loaded": final_result.visible_skills_loaded,
                    }
                )
                stored_plan = dict(final_result.proposed_plan)
                if next_cp.get("summary"):
                    stored_plan[CHECKPOINT_KEY] = next_cp
                rec.messages = msgs
                rec.phase = final_result.phase
                rec.pending_questions = final_result.questions
                rec.proposed_plan = stored_plan
                rec.skills_loaded = final_result.visible_skills_loaded
                write_db.commit()
                write_db.refresh(rec)
                public_session = _to_public(rec).model_dump(mode="json")
                public_session["active_run"] = None
            run_rec.push_event("done", {"session": public_session})
        except HTTPException as exc:
            run_rec.push_event("error", {"detail": exc.detail})
        except Exception as exc:
            logger.exception("reply_session_stream_failed session_id=%s", session_id)
            run_rec.push_event("error", {"detail": f"模型流式调用失败：{exc}"})

    try:
        run_rec = agent_run_manager.start_run(
            session_id=session_id,
            owner=owner,
            title=snapshot_title,
            model_name=snapshot_model,
            worker_fn=_worker,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    return agent_run_manager.subscribe_sse(session_id, owner, run_id=run_rec.run_id)


def subscribe_agent_session_stream(owner: str, session_id: str) -> Iterator[str]:
    """
    Re-attach an SSE client to an ongoing (or just-completed) background Agent run.
    If the run already finished before re-attaching, immediately returns the latest persisted session via `done`.
    """
    with SessionLocal() as db:
        record = _get_session_record(db, owner, session_id)
        latest_public = _to_public(record).model_dump(mode="json")

    active_or_recent = agent_run_manager.get_latest_run(session_id, owner=owner)
    if active_or_recent is not None and active_or_recent.status == "running":
        return agent_run_manager.subscribe_sse(session_id, owner, run_id=active_or_recent.run_id)

    if (
        active_or_recent is not None
        and active_or_recent.status == "error"
        and active_or_recent.finished_at is not None
        and (time.time() - active_or_recent.finished_at) < 15.0
    ):
        err_msg = active_or_recent.error_detail or "智能体后台执行出错"

        def _recent_error() -> Iterator[str]:
            yield format_sse_frame("error", {"detail": err_msg})

        return _recent_error()

    def _already_done() -> Iterator[str]:
        yield format_sse_frame("done", {"session": latest_public})

    return _already_done()


def compact_agent_session(db: Session, owner: str, session_id: str) -> AgentSession:
    """Explicit Codex-style `/compact`: compress earlier turns into rolling semantic checkpoint."""
    record = _get_session_record(db, owner, session_id)
    messages = list(record.messages or [])
    clean_plan, existing_cp = _split_plan_and_checkpoint(record.proposed_plan)
    next_cp, _, did_compact = compact_history_if_needed(
        messages=messages,
        existing_checkpoint=existing_cp,
        provider_name=record.provider_name,
        model_name=record.model_name,
        force=True,
    )
    if did_compact:
        stored_plan = dict(clean_plan)
        stored_plan[CHECKPOINT_KEY] = next_cp
        record.proposed_plan = stored_plan
        db.commit()
        db.refresh(record)
    return _to_public(record)


def confirm_and_launch_session(
    db: Session,
    owner: str,
    session_id: str,
    *,
    audio_upload_id: UUID | None = None,
    lyrics_text: str | None = None,
) -> tuple[AgentSession, MVJob]:
    record = _get_session_record(db, owner, session_id)
    effective_audio = str(audio_upload_id) if audio_upload_id else record.audio_upload_id
    if not effective_audio:
        raise HTTPException(status_code=422, detail="启动视频生成前请先上传一首歌曲音频文件")
    record.audio_upload_id = effective_audio
    if lyrics_text is not None:
        record.lyrics_text = lyrics_text

    clean_plan, existing_cp = _split_plan_and_checkpoint(record.proposed_plan)
    plan = ProposedMVPlan.model_validate(clean_plan)

    append_user_memory_facts(
        owner,
        [
            f"常用画幅 {plan.aspect_ratio} / {'纯代码渲染' if plan.render_mode == 'pure_code' else '代码+AI生图混合'}"
            + (f" / 排版偏好：{plan.lyric_style[:60]}" if plan.lyric_style else ""),
            f"曾制作曲目《{plan.title}》{f'（{plan.artist}）' if plan.artist else ''}"
            + (f"，美学：{plan.style_name}" if plan.style_name else ""),
        ],
    )

    directive_parts = []
    if plan.song_story:
        directive_parts.append(f"歌曲故事：{plan.song_story}")
    if plan.lyric_style:
        directive_parts.append(f"原创歌词排版与动效：{plan.lyric_style}")
    if plan.motion_style:
        directive_parts.append(f"原创镜头与转场语言：{plan.motion_style}")
    if plan.timeline_storyboard:
        timeline_json = json.dumps(
            [sc.model_dump() for sc in plan.timeline_storyboard],
            ensure_ascii=False,
        )
        directive_parts.append(f"已确认时间轴分镜与关键帧：{timeline_json}")
    elif plan.scenes_outline:
        directive_parts.append("确认分镜：" + " ; ".join(plan.scenes_outline))

    effective_lyrics = (record.lyrics_text or "").strip() or (plan.synced_lyrics_lrc or "").strip()
    if effective_lyrics and not (record.lyrics_text or "").strip():
        record.lyrics_text = effective_lyrics

    custom_style = StyleProfileCreate(
        name=plan.style_name or f"《{plan.title}》原创视觉",
        description=plan.song_story[:900] if plan.song_story else plan.song_theme[:900],
        visual_prompt=plan.visual_prompt or plan.song_story or f"Bespoke audio-reactive visual narrative for {plan.title}",
        render_mode=plan.render_mode,
        aspect_ratio=plan.aspect_ratio,
        fps=plan.fps,
        palette=plan.palette,
        typography=StyleTypography(lyric_style=plan.lyric_style),
        motion_config=StyleMotionConfig(
            beat_reactivity=plan.beat_reactivity,
            transition_style=plan.motion_style,
            shader_mood=plan.style_name,
        ),
        code_directives=" | ".join(directive_parts)[:3900],
    )

    job = create_job(
        db,
        owner,
        MVJobCreate(
            title=plan.title or record.title,
            artist=plan.artist,
            audio_upload_id=UUID(effective_audio),
            lyrics_text=effective_lyrics,
            custom_style=custom_style,
            provider_name=record.provider_name,
            model_name=record.model_name,
            review_provider_name=record.review_provider_name,
            review_model_name=record.review_model_name,
            image_model_name=record.image_model_name,
            selected_skills=list(record.selected_skills or []),
        ),
    )

    messages = list(record.messages or [])
    messages.append(
        {
            "role": "assistant",
            "content": f"已调度下游制作流水线！MV 任务《{job.title}》正在后台队列执行，下方可实时追踪各子 Agent 进度。",
            "ts": datetime.now(timezone.utc).isoformat(),
            "phase": "launched",
            "job_id": str(job.id),
        }
    )
    stored_plan = dict(clean_plan)
    if existing_cp.get("summary"):
        stored_plan[CHECKPOINT_KEY] = existing_cp
    record.messages = messages
    record.phase = "launched"
    record.pending_questions = []
    record.proposed_plan = stored_plan
    record.launched_job_id = str(job.id)
    db.commit()
    db.refresh(record)
    return _to_public(record), job


def list_agent_sessions(db: Session, owner: str) -> list[AgentSession]:
    records = AgentSessionRepository(db).list_by_owner(owner)
    return [_to_public(item) for item in records]


def get_agent_session(db: Session, owner: str, session_id: str) -> AgentSession:
    return _to_public(_get_session_record(db, owner, session_id))


def delete_agent_session(db: Session, owner: str, session_id: str) -> None:
    repo = AgentSessionRepository(db)
    record = _get_session_record(db, owner, session_id)
    repo.delete(record)


def _get_session_record(db: Session, owner: str, session_id: str) -> AgentSessionModel:
    record = AgentSessionRepository(db).get_by_owner(session_id, owner)
    if record is None:
        raise HTTPException(status_code=404, detail="对话会话不存在")
    return record
