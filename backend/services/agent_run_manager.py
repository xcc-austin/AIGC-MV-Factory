from __future__ import annotations

import json
import logging
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable, Iterator
from uuid import uuid4


logger = logging.getLogger("mvfactory.agent.runs")

_RUN_RETENTION_SEC = 180.0
_HEARTBEAT_SEC = 12.0


def format_sse_frame(event: str, data: Any) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False, default=str)}\n\n"


@dataclass
class AgentRunRecord:
    run_id: str
    session_id: str
    owner: str
    title: str
    model_name: str
    status: str = "running"  # running | completed | error
    started_at: float = field(default_factory=time.time)
    started_at_iso: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    finished_at: float | None = None
    active_tool: dict[str, str] | None = None
    tool_traces_count: int = 0
    reasoning_chars: int = 0
    text_chars: int = 0
    text_preview: str = ""
    error_detail: str = ""
    events: list[tuple[str, dict[str, Any]]] = field(default_factory=list)
    cond: threading.Condition = field(default_factory=threading.Condition)

    def push_event(self, event: str, payload: dict[str, Any]) -> None:
        with self.cond:
            self.events.append((event, payload))
            if event == "reasoning_delta":
                self.reasoning_chars += len(str(payload.get("delta") or ""))
            elif event == "tool_start":
                self.active_tool = {
                    "tool": str(payload.get("tool") or ""),
                    "label": str(payload.get("label") or ""),
                }
            elif event == "tool_end":
                self.active_tool = None
                self.tool_traces_count += 1
            elif event == "text_delta":
                self.active_tool = None
                delta = str(payload.get("delta") or "")
                self.text_chars += len(delta)
                if len(self.text_preview) < 160:
                    self.text_preview = (self.text_preview + delta)[:160]
            elif event == "text_reset":
                self.text_chars = 0
                self.text_preview = ""
            elif event == "done":
                self.status = "completed"
                self.active_tool = None
                self.finished_at = time.time()
            elif event == "error":
                self.status = "error"
                self.active_tool = None
                self.error_detail = str(payload.get("detail") or "")
                self.finished_at = time.time()
            self.cond.notify_all()

    def public_summary(self) -> dict[str, Any]:
        now = self.finished_at if self.finished_at is not None else time.time()
        return {
            "run_id": self.run_id,
            "session_id": self.session_id,
            "title": self.title,
            "model_name": self.model_name,
            "status": self.status,
            "started_at": self.started_at_iso,
            "elapsed_sec": round(max(0.0, now - self.started_at), 1),
            "active_tool": self.active_tool,
            "tool_count": self.tool_traces_count,
            "reasoning_chars": self.reasoning_chars,
            "text_chars": self.text_chars,
            "text_preview": self.text_preview,
        }


class AgentRunManager:
    """
    Detached background execution manager for conversational Agent turns.
    - Runs LangGraph `stream_orchestrator_agent` in a dedicated daemon thread independent of HTTP lifecycles.
    - Buffers all SSE events in order so refreshing the page or switching sessions/tabs
      never interrupts the Agent and can seamlessly re-attach and replay progress in real time.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._by_session: dict[str, AgentRunRecord] = {}

    def _prune_expired_locked(self) -> None:
        now = time.time()
        expired = [
            sid
            for sid, rec in self._by_session.items()
            if rec.status != "running" and rec.finished_at is not None and (now - rec.finished_at) > _RUN_RETENTION_SEC
        ]
        for sid in expired:
            self._by_session.pop(sid, None)

    def get_active_run(self, session_id: str, owner: str | None = None) -> AgentRunRecord | None:
        with self._lock:
            self._prune_expired_locked()
            rec = self._by_session.get(session_id)
            if rec is None or rec.status != "running":
                return None
            if owner is not None and rec.owner != owner:
                return None
            return rec

    def get_latest_run(self, session_id: str, owner: str | None = None) -> AgentRunRecord | None:
        with self._lock:
            self._prune_expired_locked()
            rec = self._by_session.get(session_id)
            if rec is None:
                return None
            if owner is not None and rec.owner != owner:
                return None
            return rec

    def get_active_summary(self, session_id: str, owner: str | None = None) -> dict[str, Any] | None:
        rec = self.get_active_run(session_id, owner=owner)
        return rec.public_summary() if rec is not None else None

    def list_active_summaries(self, owner: str) -> list[dict[str, Any]]:
        with self._lock:
            self._prune_expired_locked()
            return [
                rec.public_summary()
                for rec in self._by_session.values()
                if rec.owner == owner and rec.status == "running"
            ]

    def start_run(
        self,
        *,
        session_id: str,
        owner: str,
        title: str,
        model_name: str,
        worker_fn: Callable[[AgentRunRecord], None],
    ) -> AgentRunRecord:
        with self._lock:
            self._prune_expired_locked()
            existing = self._by_session.get(session_id)
            if existing is not None and existing.status == "running":
                raise RuntimeError("该会话正在思考输出中，请稍候或先切换到其他会话继续创作")
            record = AgentRunRecord(
                run_id=str(uuid4()),
                session_id=session_id,
                owner=owner,
                title=title,
                model_name=model_name,
            )
            self._by_session[session_id] = record

        def _runner() -> None:
            try:
                worker_fn(record)
            except Exception as exc:
                logger.exception("detached_agent_run_crashed session_id=%s", session_id)
                if record.status == "running":
                    record.push_event("error", {"detail": f"智能体后台执行异常：{exc}"})
            finally:
                if record.status == "running":
                    record.push_event("error", {"detail": "智能体后台执行异常终止"})

        thread = threading.Thread(
            target=_runner,
            name=f"agent-run-{session_id[:8]}",
            daemon=True,
        )
        thread.start()
        return record

    def subscribe_sse(
        self,
        session_id: str,
        owner: str,
        *,
        run_id: str | None = None,
    ) -> Iterator[str]:
        """
        Replay all buffered events from index 0 and stream subsequent live events as SSE.
        If the HTTP client disconnects (page refresh / tab switch), only this generator exits;
        the background Agent thread continues uninterrupted!
        """
        rec = self.get_latest_run(session_id, owner=owner)
        if rec is None or (run_id and rec.run_id != run_id):
            return

        idx = 0
        try:
            while True:
                batch: list[tuple[str, dict[str, Any]]] = []
                finished = False
                with rec.cond:
                    if idx < len(rec.events):
                        batch = list(rec.events[idx:])
                        idx = len(rec.events)
                    elif rec.status != "running":
                        finished = True
                    else:
                        rec.cond.wait(timeout=_HEARTBEAT_SEC)
                        if idx < len(rec.events):
                            batch = list(rec.events[idx:])
                            idx = len(rec.events)
                        elif rec.status != "running":
                            finished = True

                if batch:
                    for event_name, payload in batch:
                        yield format_sse_frame(event_name, payload)
                        if event_name in {"done", "error"}:
                            return
                elif finished:
                    return
                else:
                    yield ": keep-alive\n\n"
        except GeneratorExit:
            logger.debug("sse_subscriber_detached session_id=%s (agent continues in background)", session_id)


agent_run_manager = AgentRunManager()
