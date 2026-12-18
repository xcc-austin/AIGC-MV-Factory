from __future__ import annotations

import json
import logging
from copy import deepcopy
from typing import Any, Iterator

import httpx


logger = logging.getLogger("director.provider.chat")


def strict_json_schema(schema: dict[str, Any]) -> dict[str, Any]:
    """Normalize Pydantic JSON Schema for OpenAI-compatible strict outputs."""
    result = deepcopy(schema)

    def visit(value: Any) -> None:
        if isinstance(value, list):
            for item in value:
                visit(item)
            return
        if not isinstance(value, dict):
            return
        for child in value.values():
            visit(child)
        properties = value.get("properties")
        if isinstance(properties, dict):
            value["additionalProperties"] = False
            value["required"] = list(properties)

    visit(result)
    return result


class OpenAICompatibleProvider:
    def __init__(self, *, api_key: str, base_url: str, wire_api: str, path_prefix: str = "", reasoning_effort: str = "", disable_response_storage: bool = True, request_timeout_seconds: float = 300, transport_retries: int = 1, transport: httpx.BaseTransport | None = None):
        self._api_key = api_key
        self._base_url = f"{base_url.rstrip('/')}/{path_prefix.strip('/')}".rstrip("/")
        self._wire_api = wire_api
        self._reasoning_effort = reasoning_effort
        self._disable_response_storage = disable_response_storage
        self._request_timeout_seconds = request_timeout_seconds
        self._transport_retries = max(0, transport_retries)
        self._transport = transport

    def list_models(self, *, timeout_seconds: float = 15.0) -> list[str]:
        """Fetch live model IDs from the OpenAI-compatible relay's /models endpoint."""
        candidates = [f"{self._base_url}/models"]
        if not self._base_url.endswith("/v1"):
            candidates.append(f"{self._base_url}/v1/models")
        headers = {"Authorization": f"Bearer {self._api_key}", "Accept": "application/json"}
        with httpx.Client(timeout=timeout_seconds, transport=self._transport) as client:
            for url in candidates:
                try:
                    response = client.get(url, headers=headers)
                    if response.status_code != 200:
                        continue
                    payload = response.json()
                    rows = payload.get("data") if isinstance(payload, dict) else (payload if isinstance(payload, list) else [])
                    ids = sorted({str(row["id"]).strip() for row in rows or [] if isinstance(row, dict) and row.get("id")})
                    if ids:
                        return ids
                except Exception as exc:
                    logger.warning("provider_list_models_failed url=%s err=%s", url, type(exc).__name__)
        return []

    def request_chat(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Send a LangChain-style chat payload through the configured relay protocol."""
        used_wire_api = self._wire_api
        endpoint = "/responses" if used_wire_api == "responses" else "/chat/completions"
        wire_payload = self._responses_payload(payload) if used_wire_api == "responses" else payload
        logger.info("provider_chat_started wire_api=%s model=%s", used_wire_api, payload.get("model", ""))
        with httpx.Client(timeout=self._request_timeout_seconds, transport=self._transport) as client:
            def post(url: str, body: dict[str, Any]):
                retryable_statuses = {408, 425, 429, 500, 502, 503, 504, 520, 522, 524}
                for attempt in range(self._transport_retries + 1):
                    try:
                        response = client.post(
                            url,
                            headers={"Authorization": f"Bearer {self._api_key}"},
                            json=body,
                        )
                    except httpx.TransportError:
                        if attempt >= self._transport_retries:
                            raise
                        logger.info("provider_chat_retry reason=transport_error attempt=%s", attempt + 1)
                        continue
                    if response.status_code not in retryable_statuses or attempt >= self._transport_retries:
                        return response
                    logger.info(
                        "provider_chat_retry reason=retryable_status status=%s attempt=%s",
                        response.status_code,
                        attempt + 1,
                    )
                    response.close()
                raise RuntimeError("provider transport retry loop ended unexpectedly")

            response = post(f"{self._base_url}{endpoint}", wire_payload)
            # A relay may expose `/responses` yet reject its tool/schema dialect.
            # Retry the original LangChain payload once through Chat Completions;
            # authentication and rate-limit failures deliberately do not fall back.
            if response.status_code in {400, 405, 422, 501} and used_wire_api == "responses":
                logger.info("provider_chat_fallback status=%s from=responses to=chat_completions", response.status_code)
                used_wire_api = "chat_completions"
                response = post(f"{self._base_url}/chat/completions", payload)
            if response.status_code >= 400:
                logger.error("provider_chat_failed wire_api=%s status=%s", used_wire_api, response.status_code)
            response.raise_for_status()
            body = response.json()
            try:
                normalized = self._normalize_chat_response(body, used_wire_api)
            except json.JSONDecodeError:
                if used_wire_api != "chat_completions":
                    raise
                logger.info("provider_chat_retry reason=invalid_tool_arguments")
                retry_payload = deepcopy(payload)
                retry_payload["messages"] = [{
                    "role": "system",
                    "content": "每个 function.arguments 必须是严格有效的 JSON 对象。请重新完成当前任务。",
                }, *retry_payload.get("messages", [])]
                response = post(f"{self._base_url}/chat/completions", retry_payload)
                response.raise_for_status()
                normalized = self._normalize_chat_response(response.json(), used_wire_api)
        logger.info("provider_chat_completed wire_api=%s status=%s", used_wire_api, response.status_code)
        return normalized

    def stream_chat(self, payload: dict[str, Any]) -> Iterator[dict[str, Any]]:
        """
        Stream token deltas (reasoning_content, content, tool_call_chunks) via OpenAI-compatible
        `/chat/completions` SSE (`stream: true`). Falls back to non-streaming `request_chat` if
        an upstream relay rejects streaming.
        """
        stream_payload = deepcopy(payload)
        stream_payload["stream"] = True
        url = f"{self._base_url}/chat/completions"
        logger.info("provider_stream_started model=%s", stream_payload.get("model", ""))

        try:
            with httpx.Client(timeout=self._request_timeout_seconds, transport=self._transport) as client:
                with client.stream(
                    "POST",
                    url,
                    headers={
                        "Authorization": f"Bearer {self._api_key}",
                        "Accept": "text/event-stream",
                    },
                    json=stream_payload,
                ) as response:
                    if response.status_code in {400, 405, 422, 501}:
                        logger.info("provider_stream_fallback status=%s", response.status_code)
                        fallback = self.request_chat(payload)
                        yield {
                            "text": fallback.get("text", ""),
                            "reasoning": fallback.get("reasoning", ""),
                            "tool_call_chunks": [
                                {
                                    "index": idx,
                                    "id": tc.get("id", ""),
                                    "name": tc.get("name", ""),
                                    "args": json.dumps(tc.get("args", {}), ensure_ascii=False),
                                }
                                for idx, tc in enumerate(fallback.get("tool_calls", []))
                            ],
                            "usage": fallback.get("usage", {}),
                            "finish_reason": fallback.get("finish_reason"),
                        }
                        return

                    response.raise_for_status()
                    for line in response.iter_lines():
                        if not line:
                            continue
                        text_line = line.decode("utf-8", errors="ignore") if isinstance(line, bytes) else line
                        if not text_line.startswith("data:"):
                            continue
                        raw = text_line[5:].strip()
                        if not raw or raw == "[DONE]":
                            if raw == "[DONE]":
                                break
                            continue
                        try:
                            event = json.loads(raw)
                        except json.JSONDecodeError:
                            continue

                        choices = event.get("choices") or []
                        if not choices:
                            if event.get("usage"):
                                yield {"text": "", "reasoning": "", "tool_call_chunks": [], "usage": event["usage"], "finish_reason": None}
                            continue

                        choice = choices[0]
                        delta = choice.get("delta") or {}
                        reasoning_delta = str(delta.get("reasoning_content") or delta.get("reasoning") or "")
                        content_delta = str(delta.get("content") or "")
                        tc_chunks: list[dict[str, Any]] = []
                        for item in delta.get("tool_calls") or []:
                            fn = item.get("function") or {}
                            tc_chunks.append(
                                {
                                    "index": int(item.get("index", 0)),
                                    "id": item.get("id"),
                                    "name": fn.get("name"),
                                    "args": fn.get("arguments") or "",
                                }
                            )
                        finish_reason = choice.get("finish_reason")
                        usage = event.get("usage") or {}
                        if reasoning_delta or content_delta or tc_chunks or finish_reason or usage:
                            yield {
                                "text": content_delta,
                                "reasoning": reasoning_delta,
                                "tool_call_chunks": tc_chunks,
                                "usage": usage,
                                "finish_reason": finish_reason,
                            }
        except httpx.HTTPStatusError:
            raise
        except Exception as exc:
            logger.warning("provider_stream_error_fallback err=%s", exc)
            fallback = self.request_chat(payload)
            yield {
                "text": fallback.get("text", ""),
                "reasoning": fallback.get("reasoning", ""),
                "tool_call_chunks": [
                    {
                        "index": idx,
                        "id": tc.get("id", ""),
                        "name": tc.get("name", ""),
                        "args": json.dumps(tc.get("args", {}), ensure_ascii=False),
                    }
                    for idx, tc in enumerate(fallback.get("tool_calls", []))
                ],
                "usage": fallback.get("usage", {}),
                "finish_reason": fallback.get("finish_reason"),
            }

    def _responses_payload(self, payload: dict[str, Any]) -> dict[str, Any]:
        messages = payload.get("messages", [])
        instructions = "\n\n".join(str(item.get("content", "")) for item in messages if item.get("role") == "system")
        inputs = [
            item
            for message in messages
            if message.get("role") != "system"
            for item in self._responses_items(message)
        ]
        result: dict[str, Any] = {
            "model": payload["model"],
            "input": inputs,
            "store": not self._disable_response_storage,
        }
        if instructions:
            result["instructions"] = instructions
        if self._reasoning_effort:
            result["reasoning"] = {"effort": self._reasoning_effort}
        if payload.get("tools"):
            result["tools"] = [self._responses_tool(item) for item in payload["tools"]]
        if payload.get("tool_choice"):
            result["tool_choice"] = payload["tool_choice"]
        if payload.get("response_format"):
            response_format = payload["response_format"]
            result["text"] = {"format": response_format.get("json_schema", response_format)}
        return result

    @staticmethod
    def _responses_items(message: dict[str, Any]) -> list[dict[str, Any]]:
        role = message.get("role", "user")
        if role == "tool":
            output = message.get("content", "")
            if not isinstance(output, str):
                output = json.dumps(output, ensure_ascii=False)
            return [{
                "type": "function_call_output",
                "call_id": message.get("tool_call_id", ""),
                "output": output,
            }]

        content = message.get("content", "")
        if isinstance(content, list):
            converted = []
            for item in content:
                if item.get("type") == "text":
                    converted.append({"type": "input_text", "text": item.get("text", "")})
                elif item.get("type") == "image_url":
                    image = item.get("image_url", {})
                    converted.append({"type": "input_image", "image_url": image.get("url", image)})
                else:
                    converted.append(item)
            content = converted

        items: list[dict[str, Any]] = []
        if content not in ("", []):
            items.append({"role": role, "content": content})
        for tool_call in message.get("tool_calls", []):
            function = tool_call.get("function", tool_call)
            arguments = function.get("arguments", {})
            if not isinstance(arguments, str):
                arguments = json.dumps(arguments, ensure_ascii=False, separators=(",", ":"))
            items.append({
                "type": "function_call",
                "call_id": tool_call.get("id", ""),
                "name": function.get("name", ""),
                "arguments": arguments,
            })
        if not items:
            items.append({"role": role, "content": content})
        return items

    @staticmethod
    def _responses_tool(tool: dict[str, Any]) -> dict[str, Any]:
        function = tool.get("function", tool)
        return {
            "type": "function",
            "name": function["name"],
            "description": function.get("description", ""),
            "parameters": function.get("parameters", {"type": "object", "properties": {}}),
            "strict": function.get("strict", False),
        }

    @staticmethod
    def _normalize_chat_response(body: dict[str, Any], wire_api: str) -> dict[str, Any]:
        if wire_api == "responses":
            text = body.get("output_text", "")
            reasoning_parts: list[str] = []
            tool_calls: list[dict[str, Any]] = []
            for item in body.get("output", []):
                item_type = item.get("type")
                if item_type == "reasoning":
                    for s in item.get("summary") or []:
                        if isinstance(s, dict) and s.get("text"):
                            reasoning_parts.append(str(s["text"]).strip())
                    for c in item.get("content") or []:
                        if isinstance(c, dict) and c.get("text"):
                            reasoning_parts.append(str(c["text"]).strip())
                elif item_type == "function_call":
                    arguments = item.get("arguments", {})
                    tool_calls.append({
                        "id": item.get("call_id", item.get("id", "")),
                        "name": item.get("name", ""),
                        "args": json.loads(arguments) if isinstance(arguments, str) else arguments,
                    })
                for content in item.get("content", []):
                    if not text and isinstance(content, dict) and content.get("type") in {"output_text", "text"}:
                        text = content.get("text", "")
            usage = body.get("usage", {})
            return {
                "text": text,
                "reasoning": "\n".join(p for p in reasoning_parts if p).strip(),
                "tool_calls": tool_calls,
                "usage": {
                    "input_tokens": usage.get("input_tokens", 0),
                    "output_tokens": usage.get("output_tokens", 0),
                },
                "finish_reason": body.get("status", "stop"),
            }
        choice = body["choices"][0]
        message = choice["message"]
        reasoning_text = str(message.get("reasoning_content") or message.get("reasoning") or "").strip()
        tool_calls = []
        for item in message.get("tool_calls", []):
            function = item.get("function", {})
            arguments = function.get("arguments", {})
            tool_calls.append({
                "id": item.get("id", ""),
                "name": function.get("name", ""),
                "args": json.loads(arguments) if isinstance(arguments, str) else arguments,
            })
        return {
            "text": message.get("content") or "",
            "reasoning": reasoning_text,
            "tool_calls": tool_calls,
            "usage": body.get("usage", {}),
            "finish_reason": choice.get("finish_reason"),
        }
