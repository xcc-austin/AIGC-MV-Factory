from __future__ import annotations

import logging
import sqlite3
import threading
from typing import Any

from langchain.agents import AgentState
from langchain.agents.middleware import (
    AgentMiddleware,
    ModelCallLimitMiddleware,
    SummarizationMiddleware,
    ToolRetryMiddleware,
)
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage
from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.store.memory import InMemoryStore

from config.settings import ROOT_DIR, settings
from services.agent_memory import load_user_memory_facts


logger = logging.getLogger("mvfactory.agents.runtime")

_LOCK = threading.Lock()
_CHECKPOINTER: SqliteSaver | None = None
_CHECKPOINTER_TEST_MODE: bool | None = None
_STORE: InMemoryStore | None = None


def get_langgraph_checkpointer() -> SqliteSaver:
    """
    Shared persistent LangGraph SqliteSaver checkpointer.
    Uses `workspace/langgraph_checkpoints.db` in production/dev and `:memory:` in pytest
    so test runs never pollute production thread checkpoints.
    """
    global _CHECKPOINTER, _CHECKPOINTER_TEST_MODE
    is_test = settings.APP_ENV == "test"
    with _LOCK:
        if _CHECKPOINTER is not None and _CHECKPOINTER_TEST_MODE == is_test:
            return _CHECKPOINTER
        if is_test:
            conn = sqlite3.connect(":memory:", check_same_thread=False)
        else:
            db_path = ROOT_DIR / "workspace" / "langgraph_checkpoints.db"
            db_path.parent.mkdir(parents=True, exist_ok=True)
            conn = sqlite3.connect(str(db_path), check_same_thread=False)
            conn.execute("PRAGMA journal_mode=WAL;")
        saver = SqliteSaver(conn)
        saver.setup()
        _CHECKPOINTER = saver
        _CHECKPOINTER_TEST_MODE = is_test
        return saver


def get_langgraph_store() -> InMemoryStore:
    """Shared LangGraph cross-thread BaseStore hydrated from Markdown creator memory."""
    global _STORE
    with _LOCK:
        if _STORE is None:
            _STORE = InMemoryStore()
        return _STORE


def sync_owner_memory_into_store(owner: str, store: InMemoryStore | None = None) -> list[str]:
    """Hydrate persistent `.md` creator memory facts into the LangGraph BaseStore namespace."""
    target = store or get_langgraph_store()
    namespace = ("creator_memory", owner or "director")
    facts = load_user_memory_facts(owner)
    # Remove stale entries in this namespace and write current canonical facts
    for existing in target.search(namespace, limit=100):
        target.delete(namespace, existing.key)
    for idx, fact in enumerate(facts):
        target.put(namespace, f"fact_{idx:03d}", {"fact": fact})
    return facts


class NativeReasoningCaptureMiddleware(AgentMiddleware):
    """
    LangChain v1 AgentMiddleware that captures genuine native model reasoning
    (`reasoning_content` from DeepSeek / `reasoning` from OpenAI) after every model call.
    """

    def after_model(self, state: AgentState, runtime: Any) -> dict[str, Any] | None:
        messages = state.get("messages") or []
        for msg in reversed(messages):
            if isinstance(msg, AIMessage):
                reasoning = str(getattr(msg, "additional_kwargs", {}).get("reasoning") or "").strip()
                if reasoning:
                    blocks = list(state.get("reasoning_blocks") or [])
                    if not blocks or blocks[-1] != reasoning:
                        blocks.append(reasoning)
                        return {"reasoning_blocks": blocks}
                break
        return None


def build_specialist_middleware(*, run_limit: int = 6, max_tool_retries: int = 2) -> list[AgentMiddleware]:
    """Standard resilient LangChain v1 middleware stack for specialist create_agent instances."""
    return [
        ModelCallLimitMiddleware(run_limit=run_limit, exit_behavior="end"),
        ToolRetryMiddleware(
            max_retries=max_tool_retries,
            initial_delay=0.4,
            max_delay=4.0,
            on_failure="continue",
        ),
    ]


def build_orchestrator_summarization_middleware(chat_model: BaseChatModel) -> SummarizationMiddleware:
    """
    Official LangChain v1 SummarizationMiddleware configured as a HIGH-WATER safety net
    aligned with the 258.4k effective window (272,000 * 95%).
    Avoids premature mid-conversation compaction so Prompt KV-Cache hits stay >85-95%
    and full verbatim turns + lyrics are preserved up to ~90-95% window utilization.
    """
    return SummarizationMiddleware(
        model=chat_model,
        trigger=("tokens", 245_000),
        keep=("messages", 32),
        trim_tokens_to_summarize=32_000,
    )
