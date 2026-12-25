from __future__ import annotations

import base64
import hashlib
import logging
import re
import time
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse
from uuid import uuid4

import httpx
from fastapi import HTTPException
from sqlalchemy.orm import Session

from config.settings import settings
from models.base import SessionLocal
from models.user_provider import UserProviderModel
from repositories.user_provider import UserProviderRepository


logger = logging.getLogger("mvfactory.user_providers")

_SECRET_PREFIX = "enc1:"
_OFFICIAL_VENDOR_HOSTS = {
    "api.openai.com",
    "api.anthropic.com",
    "generativelanguage.googleapis.com",
    "api.deepseek.com",
    "dashscope.aliyuncs.com",
    "api.moonshot.cn",
    "open.bigmodel.cn",
    "api.x.ai",
    "ark.cn-beijing.volces.com",
}

# Latest 2026 official & popular third-party vendor presets (verified via live 2026 API catalogs)
VENDOR_PRESETS: list[dict[str, Any]] = [
    {
        "vendor": "openai",
        "name": "OpenAI",
        "category": "official",
        "description": "GPT-6.3 Astra / GPT-6.2 Sol 旗舰推理与 GPT Image 2.6 生图",
        "default_base_url": "https://api.openai.com/v1",
        "protocol": "openai_compatible",
        "capability": "both",
        "key_placeholder": "sk-proj-...",
        "docs_url": "https://platform.openai.com/api-keys",
        "default_model": "gpt-6.3-astra",
        "models": [
            {"id": "gpt-6.3-astra", "label": "GPT-6.3 Astra", "tags": ["llm", "flagship", "code", "vision", "new"]},
            {"id": "gpt-6.2-sol", "label": "GPT-6.2 Sol", "tags": ["llm", "flagship", "vision", "new"]},
            {"id": "gpt-6.1-terra", "label": "GPT-6.1 Terra", "tags": ["llm", "fast", "vision"]},
            {"id": "gpt-6-luna", "label": "GPT-6 Luna", "tags": ["llm", "fast"]},
            {"id": "gpt-image-2.6", "label": "GPT Image 2.6", "tags": ["image", "flagship", "new"]},
            {"id": "gpt-image-2.5", "label": "GPT Image 2.5", "tags": ["image"]},
        ],
    },
    {
        "vendor": "anthropic",
        "name": "Anthropic Claude",
        "category": "official",
        "description": "Claude Opus 5.6 / Sonnet 5.6 顶级代码生成与长程 Agent 编排",
        "default_base_url": "https://api.anthropic.com/v1",
        "protocol": "anthropic",
        "capability": "llm",
        "key_placeholder": "sk-ant-...",
        "docs_url": "https://console.anthropic.com/settings/keys",
        "default_model": "claude-sonnet-5-6",
        "models": [
            {"id": "claude-opus-5-6", "label": "Claude Opus 5.6", "tags": ["llm", "flagship", "code", "new"]},
            {"id": "claude-sonnet-5-6", "label": "Claude Sonnet 5.6", "tags": ["llm", "flagship", "code", "new"]},
            {"id": "claude-fable-5-2", "label": "Claude Fable 5.2", "tags": ["llm", "flagship", "new"]},
            {"id": "claude-haiku-5-5", "label": "Claude Haiku 5.5", "tags": ["llm", "fast"]},
        ],
    },
    {
        "vendor": "google",
        "name": "Google Gemini",
        "category": "official",
        "description": "Gemini 4 Carbon / Neon / 3.8 Flash 超大上下文与多模态理解",
        "default_base_url": "https://generativelanguage.googleapis.com/v1beta/openai",
        "protocol": "openai_compatible",
        "capability": "llm",
        "key_placeholder": "AIza...",
        "docs_url": "https://aistudio.google.com/app/apikey",
        "default_model": "gemini-4-carbon",
        "models": [
            {"id": "gemini-4-carbon", "label": "Gemini 4 Carbon", "tags": ["llm", "flagship", "code", "vision", "new"]},
            {"id": "gemini-4-neon", "label": "Gemini 4 Neon", "tags": ["llm", "flagship", "vision", "new"]},
            {"id": "gemini-4-hydrogen", "label": "Gemini 4 Hydrogen", "tags": ["llm", "fast", "code", "new"]},
            {"id": "gemini-3.8-flash", "label": "Gemini 3.8 Flash", "tags": ["llm", "fast", "vision"]},
            {"id": "gemini-3.5-flash-lite", "label": "Gemini 3.5 Flash Lite", "tags": ["llm", "fast"]},
        ],
    },
    {
        "vendor": "deepseek",
        "name": "DeepSeek 深度求索",
        "category": "official",
        "description": "DeepSeek V4 Pro / V4.1 Flash 高性价比中文创意与原生深度思考",
        "default_base_url": "https://api.deepseek.com/v1",
        "protocol": "openai_compatible",
        "capability": "llm",
        "key_placeholder": "sk-...",
        "docs_url": "https://platform.deepseek.com/api_keys",
        "default_model": "deepseek-v4-pro",
        "models": [
            {"id": "deepseek-v4-pro", "label": "DeepSeek V4 Pro", "tags": ["llm", "flagship", "code", "new"]},
            {"id": "deepseek-flash", "label": "DeepSeek V4.1 Flash", "tags": ["llm", "fast", "new"]},
        ],
    },
    {
        "vendor": "qwen",
        "name": "通义千问 Qwen (百炼)",
        "category": "official",
        "description": "Qwen4 Max / Qwen3.7 Plus 阿里云百炼 OpenAI 兼容接入",
        "default_base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "protocol": "openai_compatible",
        "capability": "llm",
        "key_placeholder": "sk-...",
        "docs_url": "https://bailian.console.aliyun.com/",
        "default_model": "qwen4-max",
        "models": [
            {"id": "qwen4-max", "label": "Qwen4 Max", "tags": ["llm", "flagship", "code", "new"]},
            {"id": "qwen3.7-plus", "label": "Qwen3.7 Plus", "tags": ["llm", "flagship", "new"]},
            {"id": "qwen3.7-flash", "label": "Qwen3.7 Flash", "tags": ["llm", "fast"]},
            {"id": "qwen3.8-flash", "label": "Qwen3.8 Flash", "tags": ["llm", "fast", "new"]},
            {"id": "qwen3-vl-plus", "label": "Qwen3 VL Plus", "tags": ["llm", "vision"]},
        ],
    },
    {
        "vendor": "kimi",
        "name": "月之暗面 Kimi",
        "category": "official",
        "description": "Kimi K3.1 Pro 1M 长上下文与原生视觉理解",
        "default_base_url": "https://api.moonshot.cn/v1",
        "protocol": "openai_compatible",
        "capability": "llm",
        "key_placeholder": "sk-...",
        "docs_url": "https://platform.moonshot.cn/console/api-keys",
        "default_model": "kimi-k3.1-pro",
        "models": [
            {"id": "kimi-k3.1-pro", "label": "Kimi K3.1 Pro", "tags": ["llm", "flagship", "vision", "new"]},
            {"id": "kimi-k3.1-pro-highspeed", "label": "Kimi K3.1 Pro Highspeed", "tags": ["llm", "fast", "new"]},
            {"id": "kimi-k3", "label": "Kimi K3", "tags": ["llm", "code"]},
        ],
    },
    {
        "vendor": "zhipu",
        "name": "智谱 GLM (BigModel)",
        "category": "official",
        "description": "GLM-5.3 / GLM-5.4 1M 上下文统一推理与代码生成",
        "default_base_url": "https://open.bigmodel.cn/api/paas/v4",
        "protocol": "openai_compatible",
        "capability": "llm",
        "key_placeholder": "...",
        "docs_url": "https://open.bigmodel.cn/usercenter/apikeys",
        "default_model": "glm-5.3",
        "models": [
            {"id": "glm-5.3", "label": "GLM-5.3", "tags": ["llm", "flagship", "code", "new"]},
            {"id": "glm-5.4", "label": "GLM-5.4", "tags": ["llm", "flagship", "new"]},
            {"id": "glm-5.3-flash", "label": "GLM-5.3 Flash", "tags": ["llm", "fast"]},
            {"id": "glm-4.7-flash", "label": "GLM-4.7 Flash", "tags": ["llm", "fast"]},
        ],
    },
    {
        "vendor": "xai",
        "name": "xAI Grok",
        "category": "official",
        "description": "Grok 4.7 / 4.3 长上下文推理与 Grok Imagine 生图",
        "default_base_url": "https://api.x.ai/v1",
        "protocol": "openai_compatible",
        "capability": "both",
        "key_placeholder": "xai-...",
        "docs_url": "https://console.x.ai/",
        "default_model": "grok-4.7",
        "models": [
            {"id": "grok-4.7", "label": "Grok 4.7", "tags": ["llm", "flagship", "code", "new"]},
            {"id": "grok-4.3", "label": "Grok 4.3 (1M)", "tags": ["llm", "flagship"]},
            {"id": "grok-4.20-reasoning", "label": "Grok 4.20 Reasoning", "tags": ["llm", "code"]},
            {"id": "grok-imagine-image", "label": "Grok Imagine Image", "tags": ["image", "new"]},
        ],
    },
    {
        "vendor": "volcengine",
        "name": "火山方舟 (豆包)",
        "category": "official",
        "description": "字节跳动火山方舟 OpenAI 兼容接口，支持自定义接入点与模型",
        "default_base_url": "https://ark.cn-beijing.volces.com/api/v3",
        "protocol": "openai_compatible",
        "capability": "llm",
        "key_placeholder": "ARK API Key...",
        "docs_url": "https://console.volcengine.com/ark",
        "default_model": "",
        "models": [],
    },
    {
        "vendor": "openrouter",
        "name": "OpenRouter 聚合中转",
        "category": "relay",
        "description": "一个 Key 聚合全球 OpenAI / Claude / Gemini / DeepSeek 最新模型",
        "default_base_url": "https://openrouter.ai/api/v1",
        "protocol": "openai_compatible",
        "capability": "llm",
        "key_placeholder": "sk-or-v1-...",
        "docs_url": "https://openrouter.ai/keys",
        "default_model": "openai/gpt-6.3-astra",
        "models": [
            {"id": "openai/gpt-6.3-astra", "label": "GPT-6.3 Astra (OR)", "tags": ["llm", "flagship", "new"]},
            {"id": "anthropic/claude-sonnet-5-6", "label": "Claude Sonnet 5.6 (OR)", "tags": ["llm", "flagship", "code", "new"]},
            {"id": "google/gemini-4-carbon", "label": "Gemini 4 Carbon (OR)", "tags": ["llm", "flagship", "vision", "new"]},
            {"id": "deepseek/deepseek-v4-pro", "label": "DeepSeek V4 Pro (OR)", "tags": ["llm", "code", "new"]},
        ],
    },
    {
        "vendor": "siliconflow",
        "name": "硅基流动 SiliconFlow",
        "category": "relay",
        "description": "国内高速聚合平台，支持 DeepSeek / Qwen / GLM 等全系开源旗舰",
        "default_base_url": "https://api.siliconflow.cn/v1",
        "protocol": "openai_compatible",
        "capability": "llm",
        "key_placeholder": "sk-...",
        "docs_url": "https://cloud.siliconflow.cn/account/ak",
        "default_model": "deepseek-ai/DeepSeek-V4-Pro",
        "models": [
            {"id": "deepseek-ai/DeepSeek-V4-Pro", "label": "DeepSeek V4 Pro", "tags": ["llm", "flagship", "new"]},
            {"id": "Qwen/Qwen4-Max", "label": "Qwen4 Max", "tags": ["llm", "flagship", "new"]},
        ],
    },
    {
        "vendor": "custom",
        "name": "自定义第三方中转 / 私有部署",
        "category": "relay",
        "description": "接入任意 New-API / One-API / SubAPI / vLLM / Ollama 等 OpenAI 兼容站",
        "default_base_url": "https://",
        "protocol": "openai_compatible",
        "capability": "both",
        "key_placeholder": "sk-...",
        "docs_url": "",
        "default_model": "",
        "models": [],
    },
]

VENDOR_PRESETS_BY_ID: dict[str, dict[str, Any]] = {p["vendor"]: p for p in VENDOR_PRESETS}


def _cipher_seed() -> bytes:
    seed_str = getattr(settings, "SESSION_SECRET", "") or "sonara-local-user-provider-key-v1"
    return hashlib.sha256(seed_str.encode("utf-8")).digest()


def encrypt_api_key(raw_key: str) -> str:
    cleaned = (raw_key or "").strip()
    if not cleaned:
        return ""
    if cleaned.startswith(_SECRET_PREFIX):
        return cleaned
    data = cleaned.encode("utf-8")
    seed = _cipher_seed()
    out = bytearray(len(data))
    for i, b in enumerate(data):
        mask = hashlib.sha256(seed + i.to_bytes(4, "big")).digest()[0]
        out[i] = b ^ mask
    return _SECRET_PREFIX + base64.urlsafe_b64encode(bytes(out)).decode("ascii")


def decrypt_api_key(stored: str) -> str:
    raw = (stored or "").strip()
    if not raw:
        return ""
    if not raw.startswith(_SECRET_PREFIX):
        return raw
    try:
        blob = base64.urlsafe_b64decode(raw[len(_SECRET_PREFIX):].encode("ascii"))
    except Exception:
        return ""
    seed = _cipher_seed()
    out = bytearray(len(blob))
    for i, b in enumerate(blob):
        mask = hashlib.sha256(seed + i.to_bytes(4, "big")).digest()[0]
        out[i] = b ^ mask
    return out.decode("utf-8", errors="ignore")


def mask_api_key(raw_key: str) -> str:
    key = (raw_key or "").strip()
    if not key:
        return ""
    if len(key) <= 8:
        return "•" * len(key)
    return f"{key[:4]}••••{key[-4:]}"


def _classify_url(base_url: str) -> tuple[str, str, str]:
    raw = (base_url or "").strip()
    if not raw:
        return "relay", "未配置", ""
    parsed = urlparse(raw if "://" in raw else f"https://{raw}")
    host = (parsed.netloc or parsed.path.split("/")[0]).strip().lower()
    if host in _OFFICIAL_VENDOR_HOSTS:
        return "official", "官方直连", host
    return "relay", "第三方中转", host


def _infer_model_tags(model_id: str, default_cap: str = "llm") -> list[str]:
    low = model_id.lower()
    is_img = (
        default_cap == "image"
        or any(k in low for k in ("image", "flux", "dall-e", "midjourney", "imagen", "sdxl", "kolors", "wanx"))
    )
    if is_img:
        tags = ["image"]
        if any(k in low for k in ("2.6", "pro", "ultra", "imagine")):
            tags.append("flagship")
        if any(k in low for k in ("2.6", "imagine")):
            tags.append("new")
        return tags
    tags = ["llm"]
    if any(k in low for k in ("astra", "opus", "sonnet-5", "pro", "max", "carbon", "neon", "glm-5", "grok-4.7", "6.3", "6.2")):
        tags.append("flagship")
    if any(k in low for k in ("codex", "astra", "claude", "pro", "max", "carbon", "glm-5", "grok-4")):
        tags.append("code")
    if any(k in low for k in ("vision", "vl", "gpt-6", "gemini", "kimi-k3", "claude")):
        tags.append("vision")
    if any(k in low for k in ("flash", "haiku", "mini", "terra", "luna", "highspeed", "lite", "hydrogen")):
        tags.append("fast")
    if any(k in low for k in ("6.3", "5-6", "v4", "k3.1", "glm-5", "qwen4", "gemini-4", "grok-4.7")):
        tags.append("new")
    return tags


NON_USABLE_MODEL_SUFFIXES = ("-asr", "-tts", "-ocr", "-fetch", "-search", "-embedding", "whisper", "tts-1", "text-embedding")


def _normalize_models_list(raw_models: list[Any], capability: str) -> list[dict[str, Any]]:
    seen: set[str] = set()
    normalized: list[dict[str, Any]] = []
    for item in raw_models or []:
        if isinstance(item, str):
            mid = item.strip()
            label = mid
            tags = _infer_model_tags(mid, capability)
            live = False
        elif isinstance(item, dict) and item.get("id"):
            mid = str(item["id"]).strip()
            label = str(item.get("label") or mid).strip()
            tags = list(item.get("tags") or _infer_model_tags(mid, capability))
            live = bool(item.get("live", False))
        else:
            continue
        if not mid or mid in seen:
            continue
        low = mid.lower()
        if any(sfx in low for sfx in NON_USABLE_MODEL_SUFFIXES):
            continue
        seen.add(mid)
        normalized.append({"id": mid, "label": label, "tags": tags, "live": live})
    return normalized


def _probe_remote_models(base_url: str, api_key: str, protocol: str, timeout_sec: float = 12.0) -> list[str]:
    clean_base = (base_url or "").strip().rstrip("/")
    if not clean_base or not api_key:
        return []
    candidates = [f"{clean_base}/models"]
    if not clean_base.endswith("/v1") and not clean_base.endswith("/v3") and not clean_base.endswith("/v4") and "/openai" not in clean_base:
        candidates.append(f"{clean_base}/v1/models")

    if protocol == "anthropic":
        headers = {
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
            "Accept": "application/json",
        }
    else:
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Accept": "application/json",
        }

    with httpx.Client(timeout=timeout_sec) as client:
        for url in candidates:
            try:
                res = client.get(url, headers=headers)
                if res.status_code != 200:
                    continue
                payload = res.json()
                rows = payload.get("data") if isinstance(payload, dict) else (payload if isinstance(payload, list) else [])
                ids = sorted(
                    {
                        str(row["id"]).strip()
                        for row in rows or []
                        if isinstance(row, dict) and row.get("id")
                    }
                )
                if ids:
                    return ids
            except Exception as exc:
                logger.warning("user_provider_probe_failed url=%s err=%s", url, type(exc).__name__)
    return []


def _to_public(rec: UserProviderModel) -> dict[str, Any]:
    raw_key = decrypt_api_key(rec.api_key_secret)
    conn_type, conn_label, host = _classify_url(rec.base_url)
    return {
        "id": rec.id,
        "provider_key": rec.provider_key,
        "vendor": rec.vendor,
        "display_name": rec.display_name,
        "protocol": rec.protocol,
        "capability": rec.capability,
        "base_url": rec.base_url,
        "endpoint_host": host,
        "connection_type": conn_type,
        "connection_label": conn_label,
        "has_api_key": bool(raw_key),
        "api_key_masked": mask_api_key(raw_key),
        "default_model": rec.default_model,
        "models": list(rec.models or []),
        "enabled": bool(rec.enabled),
        "is_default": bool(rec.is_default),
        "last_synced_at": rec.last_synced_at.isoformat() if rec.last_synced_at else None,
        "last_test_status": rec.last_test_status,
        "last_test_message": rec.last_test_message,
        "created_at": rec.created_at.isoformat() if rec.created_at else None,
        "updated_at": rec.updated_at.isoformat() if rec.updated_at else None,
    }


def list_vendor_presets() -> list[dict[str, Any]]:
    return VENDOR_PRESETS


def list_user_providers(db: Session, owner: str) -> list[dict[str, Any]]:
    rows = UserProviderRepository(db).list_by_owner(owner)
    return [_to_public(r) for r in rows]


def _make_provider_key(db: Session, owner: str, vendor: str) -> str:
    slug = re.sub(r"[^a-z0-9_]+", "_", (vendor or "custom").lower()).strip("_") or "custom"
    base = f"up_{slug}"
    existing = {r.provider_key for r in UserProviderRepository(db).list_by_owner(owner)}
    if base not in existing:
        return base
    for i in range(2, 100):
        cand = f"{base}_{i}"
        if cand not in existing:
            return cand
    return f"{base}_{uuid4().hex[:6]}"


def _clear_other_defaults(db: Session, owner: str, capability: str, exclude_id: str | None = None) -> None:
    for row in UserProviderRepository(db).list_defaults_by_owner(owner):
        if exclude_id and row.id == exclude_id:
            continue
        if capability == "both" or row.capability == "both" or row.capability == capability:
            row.is_default = False


def create_user_provider(db: Session, owner: str, payload: dict[str, Any]) -> dict[str, Any]:
    vendor = str(payload.get("vendor") or "custom").strip().lower()
    preset = VENDOR_PRESETS_BY_ID.get(vendor) or VENDOR_PRESETS_BY_ID["custom"]

    display_name = str(payload.get("display_name") or preset["name"]).strip()[:120]
    base_url = str(payload.get("base_url") or preset["default_base_url"]).strip().rstrip("/")
    api_key = str(payload.get("api_key") or "").strip()
    protocol = str(payload.get("protocol") or preset["protocol"]).strip()
    capability = str(payload.get("capability") or preset["capability"]).strip()
    if protocol not in {"openai_compatible", "openai_responses", "anthropic", "openai_image"}:
        protocol = "openai_compatible"
    if capability not in {"llm", "image", "both"}:
        capability = "llm"

    if not base_url or not (base_url.startswith("http://") or base_url.startswith("https://")):
        raise HTTPException(status_code=422, detail="请填写有效的接口地址")
    if not api_key:
        raise HTTPException(status_code=422, detail="请填写该厂商或中转站的 API Key")

    raw_models = payload.get("models")
    models_list = _normalize_models_list(
        raw_models if raw_models is not None else list(preset.get("models") or []),
        capability,
    )

    auto_sync = bool(payload.get("auto_sync", True))
    synced_at = None
    if auto_sync and settings.APP_ENV != "test":
        live_ids = _probe_remote_models(base_url, api_key, protocol)
        if live_ids:
            existing_map = {m["id"]: m for m in models_list}
            merged = []
            for mid in live_ids:
                if mid in existing_map:
                    merged.append({**existing_map[mid], "live": True})
                else:
                    merged.append(
                        {
                            "id": mid,
                            "label": mid,
                            "tags": _infer_model_tags(mid, capability),
                            "live": True,
                        }
                    )
            models_list = _normalize_models_list(merged, capability)
            synced_at = datetime.now(timezone.utc)

    default_model = str(payload.get("default_model") or "").strip()
    if not default_model:
        preset_def = str(preset.get("default_model") or "")
        if preset_def and any(m["id"] == preset_def for m in models_list):
            default_model = preset_def
        elif models_list:
            default_model = models_list[0]["id"]

    is_default = bool(payload.get("is_default", False))
    rec_id = str(uuid4())
    if is_default:
        _clear_other_defaults(db, owner, capability)

    record = UserProviderModel(
        id=rec_id,
        owner=owner,
        provider_key=_make_provider_key(db, owner, vendor),
        vendor=vendor,
        display_name=display_name or "自定义模型渠道",
        protocol=protocol,
        capability=capability,
        base_url=base_url,
        api_key_secret=encrypt_api_key(api_key),
        default_model=default_model,
        models=models_list,
        enabled=bool(payload.get("enabled", True)),
        is_default=is_default,
        last_synced_at=synced_at,
        last_test_status="ok" if synced_at else "untested",
        last_test_message=f"已实时拉取 {len(models_list)} 款模型" if synced_at else "",
    )
    UserProviderRepository(db).add(record)
    return _to_public(record)


def update_user_provider(db: Session, owner: str, provider_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    repo = UserProviderRepository(db)
    record = repo.get_by_owner(provider_id, owner)
    if record is None:
        raise HTTPException(status_code=404, detail="未找到该模型渠道配置")

    if "display_name" in payload and str(payload["display_name"]).strip():
        record.display_name = str(payload["display_name"]).strip()[:120]
    if "base_url" in payload and str(payload["base_url"]).strip():
        url = str(payload["base_url"]).strip().rstrip("/")
        if not (url.startswith("http://") or url.startswith("https://")):
            raise HTTPException(status_code=422, detail="Base URL 必须以 http:// 或 https:// 开头")
        record.base_url = url
    if "api_key" in payload and str(payload["api_key"]).strip():
        record.api_key_secret = encrypt_api_key(str(payload["api_key"]).strip())
    if "protocol" in payload and payload["protocol"] in {"openai_compatible", "openai_responses", "anthropic", "openai_image"}:
        record.protocol = str(payload["protocol"])
    if "capability" in payload and payload["capability"] in {"llm", "image", "both"}:
        record.capability = str(payload["capability"])
    if "models" in payload and isinstance(payload["models"], list):
        record.models = _normalize_models_list(payload["models"], record.capability)
    if "default_model" in payload:
        record.default_model = str(payload["default_model"] or "").strip()
    if "enabled" in payload:
        record.enabled = bool(payload["enabled"])
    if "is_default" in payload:
        want_default = bool(payload["is_default"])
        if want_default:
            _clear_other_defaults(db, owner, record.capability, exclude_id=record.id)
        record.is_default = want_default

    repo.save(record)
    return _to_public(record)


def delete_user_provider(db: Session, owner: str, provider_id: str) -> None:
    repo = UserProviderRepository(db)
    record = repo.get_by_owner(provider_id, owner)
    if record is None:
        raise HTTPException(status_code=404, detail="未找到该模型渠道配置")
    repo.delete(record)


def sync_user_provider_models(db: Session, owner: str, provider_id: str) -> dict[str, Any]:
    repo = UserProviderRepository(db)
    record = repo.get_by_owner(provider_id, owner)
    if record is None:
        raise HTTPException(status_code=404, detail="未找到该模型渠道配置")

    api_key = decrypt_api_key(record.api_key_secret)
    if not api_key:
        raise HTTPException(status_code=422, detail="请先配置有效的 API Key")

    live_ids = _probe_remote_models(record.base_url, api_key, record.protocol)
    if not live_ids:
        record.last_test_status = "error"
        record.last_test_message = "未能拉取到模型列表，请检查接口地址与密钥"
        db.commit()
        db.refresh(record)
        raise HTTPException(status_code=502, detail=record.last_test_message)

    existing_map = {str(m.get("id")): m for m in (record.models or []) if isinstance(m, dict) and m.get("id")}
    merged = []
    for mid in live_ids:
        if mid in existing_map:
            merged.append({**existing_map[mid], "live": True})
        else:
            merged.append(
                {
                    "id": mid,
                    "label": mid,
                    "tags": _infer_model_tags(mid, record.capability),
                    "live": True,
                }
            )
    record.models = _normalize_models_list(merged, record.capability)
    if not record.default_model and record.models:
        record.default_model = record.models[0]["id"]
    record.last_synced_at = datetime.now(timezone.utc)
    record.last_test_status = "ok"
    record.last_test_message = f"同步成功，共发现 {len(record.models)} 款在线模型"
    db.commit()
    db.refresh(record)
    return _to_public(record)


def test_user_provider(db: Session, owner: str, provider_id: str) -> dict[str, Any]:
    repo = UserProviderRepository(db)
    record = repo.get_by_owner(provider_id, owner)
    if record is None:
        raise HTTPException(status_code=404, detail="未找到该模型渠道配置")

    api_key = decrypt_api_key(record.api_key_secret)
    if not api_key:
        raise HTTPException(status_code=422, detail="请先填写 API Key")

    t0 = time.perf_counter()
    try:
        live_ids = _probe_remote_models(record.base_url, api_key, record.protocol, timeout_sec=10.0)
        latency_ms = int((time.perf_counter() - t0) * 1000)
        if live_ids:
            record.last_test_status = "ok"
            record.last_test_message = f"连通正常 ({latency_ms}ms · 在线 {len(live_ids)} 款模型)"
            db.commit()
            db.refresh(record)
            return {
                "ok": True,
                "latency_ms": latency_ms,
                "model_count": len(live_ids),
                "message": record.last_test_message,
                "provider": _to_public(record),
            }
        # Some relays disable /models; fall back to lightweight /chat/completions probe if model is set
        if record.default_model and record.protocol != "openai_image":
            url = f"{record.base_url.rstrip('/')}/chat/completions"
            headers = {"Authorization": f"Bearer {api_key}"}
            if record.protocol == "anthropic":
                url = f"{record.base_url.rstrip('/')}/messages"
                headers = {"x-api-key": api_key, "anthropic-version": "2023-06-01"}
                body: dict[str, Any] = {
                    "model": record.default_model,
                    "max_tokens": 8,
                    "messages": [{"role": "user", "content": "ping"}],
                }
            else:
                body = {
                    "model": record.default_model,
                    "max_tokens": 8,
                    "messages": [{"role": "user", "content": "ping"}],
                }
            with httpx.Client(timeout=12.0) as client:
                res = client.post(url, headers=headers, json=body)
                latency_ms = int((time.perf_counter() - t0) * 1000)
                if res.status_code < 400:
                    record.last_test_status = "ok"
                    record.last_test_message = f"对话接口连通正常 ({latency_ms}ms)"
                    db.commit()
                    db.refresh(record)
                    return {
                        "ok": True,
                        "latency_ms": latency_ms,
                        "model_count": len(record.models or []),
                        "message": record.last_test_message,
                        "provider": _to_public(record),
                    }
                err_msg = f"HTTP {res.status_code}: {res.text[:160]}"
        else:
            err_msg = "接口无响应或 API Key 无效"
    except Exception as exc:
        latency_ms = int((time.perf_counter() - t0) * 1000)
        err_msg = f"连接失败：{exc}"

    record.last_test_status = "error"
    record.last_test_message = err_msg[:240]
    db.commit()
    db.refresh(record)
    return {
        "ok": False,
        "latency_ms": latency_ms,
        "model_count": 0,
        "message": record.last_test_message,
        "provider": _to_public(record),
    }


# ---------------- Runtime Lookups for ProviderService & Image Studio ----------------

def get_user_provider_runtime(owner: str | None, provider_key_or_id: str) -> dict[str, Any] | None:
    """Resolve an enabled user-owned provider with decrypted API key for LLM/Image execution."""
    if not owner or not provider_key_or_id:
        return None
    try:
        with SessionLocal() as db:
            row = UserProviderRepository(db).get_enabled_by_key_or_id(owner, provider_key_or_id)
            if row is None:
                return None
            api_key = decrypt_api_key(row.api_key_secret)
            if not api_key:
                return None
            return {
                "id": row.id,
                "provider_key": row.provider_key,
                "vendor": row.vendor,
                "display_name": row.display_name,
                "protocol": row.protocol,
                "capability": row.capability,
                "base_url": row.base_url,
                "api_key": api_key,
                "default_model": row.default_model,
                "models": list(row.models or []),
            }
    except Exception:
        return None


def list_enabled_user_providers_runtime(owner: str | None) -> list[dict[str, Any]]:
    if not owner:
        return []
    try:
        with SessionLocal() as db:
            rows = UserProviderRepository(db).list_by_owner(owner, enabled_only=True)
            out = []
            for row in rows:
                api_key = decrypt_api_key(row.api_key_secret)
                out.append(
                    {
                        "id": row.id,
                        "provider_key": row.provider_key,
                        "vendor": row.vendor,
                        "display_name": row.display_name,
                        "protocol": row.protocol,
                        "capability": row.capability,
                        "base_url": row.base_url,
                        "api_key": api_key,
                        "configured": bool(api_key),
                        "default_model": row.default_model,
                        "models": list(row.models or []),
                        "is_default": bool(row.is_default),
                    }
                )
            return out
    except Exception:
        return []
