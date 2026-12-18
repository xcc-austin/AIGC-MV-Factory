from __future__ import annotations

import json
import logging
from copy import deepcopy
from typing import Any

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
            tool_calls: list[dict[str, Any]] = []
            for item in body.get("output", []):
                if item.get("type") == "function_call":
                    arguments = item.get("arguments", {})
                    tool_calls.append({
                        "id": item.get("call_id", item.get("id", "")),
                        "name": item.get("name", ""),
                        "args": json.loads(arguments) if isinstance(arguments, str) else arguments,
                    })
                for content in item.get("content", []):
                    if not text and content.get("type") in {"output_text", "text"}:
                        text = content.get("text", "")
            usage = body.get("usage", {})
            return {
                "text": text,
                "tool_calls": tool_calls,
                "usage": {
                    "input_tokens": usage.get("input_tokens", 0),
                    "output_tokens": usage.get("output_tokens", 0),
                },
                "finish_reason": body.get("status", "stop"),
            }
        choice = body["choices"][0]
        message = choice["message"]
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
            "tool_calls": tool_calls,
            "usage": body.get("usage", {}),
            "finish_reason": choice.get("finish_reason"),
        }
