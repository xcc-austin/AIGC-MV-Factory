from __future__ import annotations

import asyncio
import json
from operator import itemgetter
from typing import Any, Iterator, Sequence

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, AIMessageChunk, BaseMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.output_parsers.openai_tools import JsonOutputKeyToolsParser, PydanticToolsParser
from langchain_core.outputs import ChatGeneration, ChatGenerationChunk, ChatResult
from langchain_core.runnables import Runnable, RunnableMap, RunnablePassthrough
from langchain_core.tools import BaseTool
from langchain_core.utils.function_calling import convert_to_openai_tool
from pydantic import BaseModel


def _message_payload(message: BaseMessage) -> dict[str, Any]:
    if isinstance(message, SystemMessage):
        role = "system"
    elif isinstance(message, HumanMessage):
        role = "user"
    elif isinstance(message, ToolMessage):
        return {"role": "tool", "content": message.content, "tool_call_id": message.tool_call_id}
    elif isinstance(message, AIMessage):
        payload: dict[str, Any] = {"role": "assistant", "content": message.content}
        reasoning = message.additional_kwargs.get("reasoning")
        if reasoning and message.tool_calls:
            payload["reasoning_content"] = str(reasoning)
        if message.tool_calls:
            payload["tool_calls"] = [
                {
                    "id": call["id"],
                    "type": "function",
                    "function": {
                        "name": call["name"],
                        "arguments": json.dumps(call["args"], ensure_ascii=False, separators=(",", ":"), sort_keys=True),
                    },
                }
                for call in message.tool_calls
            ]
        return payload
    else:
        role = message.type
    return {"role": role, "content": message.content}


def _usage_metadata(raw: dict[str, Any]) -> dict[str, int] | None:
    if not raw:
        return None
    input_tokens = int(raw.get("input_tokens", raw.get("prompt_tokens", 0)))
    output_tokens = int(raw.get("output_tokens", raw.get("completion_tokens", 0)))
    return {"input_tokens": input_tokens, "output_tokens": output_tokens, "total_tokens": input_tokens + output_tokens}


class RelayChatModel(BaseChatModel):
    """LangChain ChatModel facade over the workspace's private relay transport."""

    model: str
    transport: Any

    @property
    def _llm_type(self) -> str:
        return "director-relay"

    @property
    def _identifying_params(self) -> dict[str, Any]:
        return {"model": self.model}

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: Any = None,
        **kwargs: Any,
    ) -> ChatResult:
        payload: dict[str, Any] = {
            "model": self.model,
            "messages": [_message_payload(message) for message in messages],
        }
        for key in ("tools", "tool_choice", "response_format"):
            if kwargs.get(key) is not None:
                payload[key] = kwargs[key]
        if stop:
            payload["stop"] = stop

        normalized = self.transport.request_chat(payload)
        tool_calls = [
            {"id": item["id"], "name": item["name"], "args": item.get("args", {}), "type": "tool_call"}
            for item in normalized.get("tool_calls", [])
        ]
        additional_kwargs: dict[str, Any] = {}
        if normalized.get("reasoning"):
            additional_kwargs["reasoning"] = normalized["reasoning"]
        message = AIMessage(
            content=normalized.get("text", ""),
            tool_calls=tool_calls,
            additional_kwargs=additional_kwargs,
            usage_metadata=_usage_metadata(normalized.get("usage", {})),
            response_metadata={"finish_reason": normalized.get("finish_reason")},
        )
        return ChatResult(generations=[ChatGeneration(message=message)])

    def _stream(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: Any = None,
        **kwargs: Any,
    ) -> Iterator[ChatGenerationChunk]:
        payload: dict[str, Any] = {
            "model": self.model,
            "messages": [_message_payload(message) for message in messages],
        }
        for key in ("tools", "tool_choice", "response_format"):
            if kwargs.get(key) is not None:
                payload[key] = kwargs[key]
        if stop:
            payload["stop"] = stop

        for delta in self.transport.stream_chat(payload):
            text = delta.get("text", "")
            reasoning = delta.get("reasoning", "")
            tc_chunks = delta.get("tool_call_chunks") or []
            additional_kwargs: dict[str, Any] = {}
            if reasoning:
                additional_kwargs["reasoning"] = reasoning
            usage = _usage_metadata(delta.get("usage") or {})
            response_metadata: dict[str, Any] = {}
            if delta.get("finish_reason"):
                response_metadata["finish_reason"] = delta["finish_reason"]

            chunk_msg = AIMessageChunk(
                content=text,
                tool_call_chunks=tc_chunks,
                additional_kwargs=additional_kwargs,
                usage_metadata=usage,
                response_metadata=response_metadata,
            )
            gen_chunk = ChatGenerationChunk(message=chunk_msg)
            if run_manager and text:
                run_manager.on_llm_new_token(text, chunk=gen_chunk)
            yield gen_chunk

    async def _agenerate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: Any = None,
        **kwargs: Any,
    ) -> ChatResult:
        return await asyncio.to_thread(
            self._generate,
            messages,
            stop,
            run_manager,
            **kwargs,
        )

    def bind_tools(
        self,
        tools: Sequence[dict[str, Any] | type | BaseTool],
        *,
        tool_choice: str | None = None,
        **kwargs: Any,
    ) -> Runnable:
        formatted = [convert_to_openai_tool(tool) for tool in tools]
        normalized_choice: Any = tool_choice
        if tool_choice == "any":
            normalized_choice = "required"
        elif tool_choice and tool_choice not in {"auto", "none", "required"}:
            normalized_choice = {
                "type": "function",
                "function": {"name": tool_choice},
            }
        return self.bind(tools=formatted, tool_choice=normalized_choice, **kwargs)

    def with_structured_output(
        self,
        schema: dict[str, Any] | type[BaseModel],
        *,
        include_raw: bool = False,
        **kwargs: Any,
    ) -> Runnable:
        tool = convert_to_openai_tool(schema)
        bound = self.bind_tools([tool], tool_choice=tool["function"]["name"], **kwargs)
        if isinstance(schema, type) and issubclass(schema, BaseModel):
            parser = PydanticToolsParser(tools=[schema], first_tool_only=True)
        else:
            parser = JsonOutputKeyToolsParser(key_name=tool["function"]["name"], first_tool_only=True)
        if include_raw:
            parsed = RunnablePassthrough.assign(
                parsed=itemgetter("raw") | parser,
                parsing_error=lambda _: None,
            )
            parse_failure = RunnablePassthrough.assign(parsed=lambda _: None)
            return RunnableMap(raw=bound) | parsed.with_fallbacks(
                [parse_failure],
                exception_key="parsing_error",
            )
        return bound | parser
