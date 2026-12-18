from __future__ import annotations

import base64
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Literal

import httpx


@dataclass(frozen=True)
class ImageGenerationInput:
    prompt: str
    model: str
    size: str
    quality: Literal["low", "medium", "high", "auto"]
    output_format: Literal["png", "jpeg", "webp"]
    retry_attempts: int = 1


@dataclass(frozen=True)
class ImageGenerationOutput:
    image_bytes: bytes
    revised_prompt: str = ""


class OpenAIImageProvider:
    """Minimal adapter for OpenAI-compatible GPT Image generation and editing."""

    def __init__(
        self,
        *,
        api_key: str,
        base_url: str,
        timeout_seconds: float = 420,
        retry_base_delay_seconds: float = 1,
        transport: httpx.BaseTransport | None = None,
        sleeper: Callable[[float], None] = time.sleep,
    ):
        self._api_key = api_key
        self._base_url = base_url.rstrip("/")
        self._timeout_seconds = timeout_seconds
        self._retry_base_delay_seconds = retry_base_delay_seconds
        self._transport = transport
        self._sleeper = sleeper

    def generate(self, request: ImageGenerationInput) -> ImageGenerationOutput:
        payload = self._payload(request, include_count=True)
        with self._client() as client:
            response = self._post_with_retries(
                lambda: client.post(f"{self._base_url}/images/generations", json=payload),
                request.retry_attempts,
            )
            return self._parse_response(response, client)

    def edit(self, request: ImageGenerationInput, *, source_paths: list[Path] | None = None, source_path: Path | None = None, mask_path: Path | None = None) -> ImageGenerationOutput:
        paths = source_paths or ([source_path] if source_path else [])
        if not paths:
            raise ValueError("至少需要一张参考图")
        files: list[tuple[str, tuple[str, bytes, str]]] = [
            ("image", (path.name, path.read_bytes(), self._media_type(path))) for path in paths
        ]
        if mask_path is not None:
            files.append(("mask", (mask_path.name, mask_path.read_bytes(), self._media_type(mask_path))))
        data = {key: str(value) for key, value in self._payload(request, include_count=False).items()}
        with self._client() as client:
            response = self._post_with_retries(
                lambda: client.post(f"{self._base_url}/images/edits", data=data, files=files),
                request.retry_attempts,
            )
            return self._parse_response(response, client)

    def list_models(self) -> list[str]:
        with self._client() as client:
            response = client.get(f"{self._base_url}/models")
            if response.is_error:
                return []
            payload = response.json()
        rows = payload.get("data") if isinstance(payload, dict) else None
        return sorted({row["id"] for row in rows or [] if isinstance(row, dict) and isinstance(row.get("id"), str) and "image" in row["id"].lower()})

    def _client(self) -> httpx.Client:
        return httpx.Client(
            timeout=self._timeout_seconds,
            transport=self._transport,
            headers={"Authorization": f"Bearer {self._api_key}", "Accept": "application/json"},
        )

    def _post_with_retries(self, operation: Callable[[], httpx.Response], retry_attempts: int) -> httpx.Response:
        retryable_statuses = {408, 409, 425, 429, 500, 502, 503, 504, 520, 522, 524}
        last_error: httpx.RequestError | None = None
        for attempt in range(retry_attempts + 1):
            try:
                response = operation()
            except httpx.RequestError as error:
                last_error = error
                if attempt >= retry_attempts:
                    raise RuntimeError("图像服务连接失败，请稍后再试") from error
            else:
                if response.status_code not in retryable_statuses or attempt >= retry_attempts:
                    return response
                response.close()
            self._sleeper(self._retry_base_delay_seconds * (2**attempt))
        raise RuntimeError("图像服务连接失败，请稍后再试") from last_error

    @staticmethod
    def _payload(request: ImageGenerationInput, *, include_count: bool) -> dict[str, str | int]:
        payload: dict[str, str | int] = {
            "model": request.model,
            "prompt": request.prompt,
            "size": request.size,
            "quality": request.quality,
            "output_format": request.output_format,
        }
        if include_count:
            payload["n"] = 1
        return payload

    @staticmethod
    def _media_type(path: Path) -> str:
        return {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}.get(path.suffix.lower(), "application/octet-stream")

    @staticmethod
    def _parse_response(response: httpx.Response, client: httpx.Client) -> ImageGenerationOutput:
        if response.is_error:
            detail = OpenAIImageProvider._error_detail(response)
            raise RuntimeError(f"图像服务请求失败（{response.status_code}）：{detail}")
        payload = response.json()
        data = payload.get("data") if isinstance(payload, dict) else None
        first = data[0] if isinstance(data, list) and data and isinstance(data[0], dict) else None
        if first is None:
            raise RuntimeError("图像服务没有返回可用图像")
        encoded = first.get("b64_json")
        if isinstance(encoded, str):
            if encoded.lstrip().startswith("data:") and "," in encoded:
                encoded = encoded.split(",", 1)[1]
            image_bytes = base64.b64decode(encoded)
        elif isinstance(first.get("url"), str):
            image_response = client.get(first["url"])
            image_response.raise_for_status()
            image_bytes = image_response.content
        else:
            raise RuntimeError("图像服务没有返回 b64_json 或 URL")
        return ImageGenerationOutput(image_bytes=image_bytes, revised_prompt=str(first.get("revised_prompt") or ""))

    @staticmethod
    def _error_detail(response: httpx.Response) -> str:
        """Prefer the relay's structured message/code over an unreadable JSON dump."""
        try:
            payload = response.json()
        except ValueError:
            return response.text[:500].replace("\n", " ").strip() or "上游服务未返回错误说明"
        error = payload.get("error") if isinstance(payload, dict) else None
        if isinstance(error, dict):
            message = str(error.get("message") or error.get("detail") or "").strip()
            code = str(error.get("code") or "").strip()
            if message:
                return f"{message} [{code}]" if code else message
        if isinstance(error, str) and error.strip():
            return error.strip()
        detail = payload.get("detail") if isinstance(payload, dict) else None
        if isinstance(detail, str) and detail.strip():
            return detail.strip()
        return response.text[:500].replace("\n", " ").strip() or "上游服务未返回错误说明"
