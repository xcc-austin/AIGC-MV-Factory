from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Request, status
from fastapi.responses import StreamingResponse

from schemas.agent_session import (
    AgentMessageCreate,
    AgentSession,
    AgentSessionConfirmRequest,
    AgentSessionCreate,
)
from services.agent_chat import (
    compact_agent_session,
    confirm_and_launch_session,
    create_agent_session,
    create_agent_session_stream,
    delete_agent_session,
    get_agent_session,
    list_agent_sessions,
    reply_agent_session,
    reply_agent_session_stream,
    subscribe_agent_session_stream,
)
from services.agent_memory import clear_user_memory, load_user_memory_facts
from services.agent_run_manager import agent_run_manager
from services.auth import database_session, require_user


router = APIRouter(prefix="/agent/sessions", tags=["agent"])


@router.get("/memory")
def get_memory(request: Request, db=Depends(database_session)):
    owner = require_user(request, db)
    return {"facts": load_user_memory_facts(owner)}


@router.delete("/memory")
def reset_memory(request: Request, db=Depends(database_session)):
    owner = require_user(request, db)
    clear_user_memory(owner)
    return {"ok": True}


@router.get("/active-runs")
def active_runs(request: Request, db=Depends(database_session)):
    owner = require_user(request, db)
    return {"runs": agent_run_manager.list_active_summaries(owner)}


@router.get("", response_model=list[AgentSession])
def sessions(request: Request, db=Depends(database_session)):
    return list_agent_sessions(db, require_user(request, db))


SSE_HEADERS = {
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
    "Connection": "keep-alive",
}


@router.post("", response_model=AgentSession, status_code=status.HTTP_201_CREATED)
def create(payload: AgentSessionCreate, request: Request, db=Depends(database_session)):
    return create_agent_session(db, require_user(request, db), payload)


@router.post("/stream")
def create_stream(payload: AgentSessionCreate, request: Request, db=Depends(database_session)):
    owner = require_user(request, db)
    return StreamingResponse(
        create_agent_session_stream(owner, payload),
        media_type="text/event-stream",
        headers=SSE_HEADERS,
    )


@router.get("/{session_id}", response_model=AgentSession)
def detail(session_id: UUID, request: Request, db=Depends(database_session)):
    return get_agent_session(db, require_user(request, db), str(session_id))


@router.get("/{session_id}/stream")
def attach_stream(session_id: UUID, request: Request, db=Depends(database_session)):
    owner = require_user(request, db)
    return StreamingResponse(
        subscribe_agent_session_stream(owner, str(session_id)),
        media_type="text/event-stream",
        headers=SSE_HEADERS,
    )


@router.post("/{session_id}/messages", response_model=AgentSession)
def send_message(session_id: UUID, payload: AgentMessageCreate, request: Request, db=Depends(database_session)):
    return reply_agent_session(db, require_user(request, db), str(session_id), payload)


@router.post("/{session_id}/messages/stream")
def send_message_stream(session_id: UUID, payload: AgentMessageCreate, request: Request, db=Depends(database_session)):
    owner = require_user(request, db)
    return StreamingResponse(
        reply_agent_session_stream(owner, str(session_id), payload),
        media_type="text/event-stream",
        headers=SSE_HEADERS,
    )


@router.post("/{session_id}/compact", response_model=AgentSession)
def compact(session_id: UUID, request: Request, db=Depends(database_session)):
    return compact_agent_session(db, require_user(request, db), str(session_id))


@router.post("/{session_id}/confirm")
def confirm(session_id: UUID, payload: AgentSessionConfirmRequest, request: Request, db=Depends(database_session)):
    session, job = confirm_and_launch_session(
        db,
        require_user(request, db),
        str(session_id),
        audio_upload_id=payload.audio_upload_id,
        lyrics_text=payload.lyrics_text,
    )
    return {"session": session, "job": job}


@router.delete("/{session_id}")
def remove(session_id: UUID, request: Request, db=Depends(database_session)):
    delete_agent_session(db, require_user(request, db), str(session_id))
    return {"ok": True}
