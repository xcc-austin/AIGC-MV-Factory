from __future__ import annotations

import json
import logging
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import yaml

from config.settings import ROOT_DIR, provider_registry, settings
from infrastructure.cache.redis_client import redis_bus
from infrastructure.providers.openai_image import OpenAIImageProvider
from infrastructure.providers.registry import provider_service


logger = logging.getLogger("mvfactory.models")

CATALOG_FILE = ROOT_DIR / "backend" / "config" / "models_catalog.yaml"
REDIS_CATALOG_KEY = "mv:models:catalog:v2"
OFFICIAL_HOSTS = {"api.openai.com", "api.deepseek.com"}


def _classify_connection(base_url: str) -> tuple[str, str, str]:
    raw = (base_url or "").strip()
    if not raw:
        return "relay", "未配置", ""
    parsed = urlparse(raw if "://" in raw else f"https://{raw}")
    host = (parsed.netloc or parsed.path.split("/")[0]).strip().lower()
    if host in OFFICIAL_HOSTS:
        return "official", "官方直连", host
    return "relay", "中转站", host


def _load_static_catalog() -> dict[str, Any]:
    if not CATALOG_FILE.is_file():
        return {"providers": {}}
    data = yaml.safe_load(CATALOG_FILE.read_text(encoding="utf-8"))
    return data if isinstance(data, dict) else {"providers": {}}


def _save_static_catalog(payload: dict[str, Any]) -> None:
    try:
        CATALOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        CATALOG_FILE.write_text(
            yaml.safe_dump(payload, allow_unicode=True, sort_keys=False),
            encoding="utf-8",
        )
    except Exception as exc:
        logger.warning("save_model_catalog_failed err=%s", exc)


NON_CHAT_SUFFIXES = ("-asr", "-tts", "-ocr", "-fetch", "-search", "-embedding")


def _is_usable_model(model_id: str, capability: str) -> bool:
    low = model_id.lower()
    if capability == "llm" and any(low.endswith(sfx) for sfx in NON_CHAT_SUFFIXES):
        return False
    return True


def _friendly_label(model_id: str) -> str:
    known = {
        "gpt-6.3-astra": "GPT-6.3 Astra",
        "gpt-6.2-astra": "GPT-6.2 Astra",
        "gpt-6.2-sol": "GPT-6.2 Sol",
        "gpt-6.1-sol": "GPT-6.1 Sol",
        "gpt-6-astra": "GPT-6 Astra",
        "gpt-6-sol": "GPT-6 Sol",
        "gpt-5.6-sol": "GPT-5.6 Sol",
        "gpt-5.6-terra": "GPT-5.6 Terra",
        "codex-auto-review": "Codex Auto Review",
        "deepseek-v4-pro": "DeepSeek V4 Pro",
        "deepseek-v4.1-flash": "DeepSeek V4.1 Flash",
        "deepseek-v4.1-flash-1214": "DeepSeek V4.1 Flash 1214",
        "deepseek-v4.1-flash-1017": "DeepSeek V4.1 Flash 1017",
        "deepseek-flash": "DeepSeek Flash",
        "gpt-image-2.6": "GPT Image 2.6",
        "gpt-image-2.6-flare": "GPT Image 2.6 Flare",
        "gpt-image-2.6-sunburst": "GPT Image 2.6 Sunburst",
        "gpt-image-2.5": "GPT Image 2.5",
        "gpt-image-2.5-flare": "GPT Image 2.5 Flare",
        "gpt-image-2.5-sunburst": "GPT Image 2.5 Sunburst",
        "gpt-image-2": "GPT Image 2",
    }
    return known.get(model_id, model_id)


def _infer_tags(model_id: str, capability: str) -> list[str]:
    low = model_id.lower()
    if capability == "image":
        tags = ["image"]
        if "2.6" in low:
            tags.append("flagship")
        if "flare" in low:
            tags.append("cinematic")
        if "sunburst" in low:
            tags.append("vibrant")
        return tags
    tags = ["llm"]
    if any(k in low for k in ("astra", "pro", "6.3", "6.2")):
        tags.append("flagship")
    if any(k in low for k in ("codex", "astra", "pro")):
        tags.append("code")
    if any(k in low for k in ("gpt-6", "astra", "sol")):
        tags.append("vision")
    if any(k in low for k in ("flash", "terra", "mini")):
        tags.append("fast")
    if any(k in low for k in ("6.3", "v4.1", "v4-pro")):
        tags.append("new")
    if "review" in low:
        tags.append("review")
    return tags


def _merge_provider_models(
    existing_items: list[dict[str, Any]],
    live_ids: list[str],
    capability: str,
) -> list[dict[str, Any]]:
    existing_by_id: dict[str, dict[str, Any]] = {
        str(item["id"]): {
            "id": str(item["id"]),
            "label": _friendly_label(str(item["id"])),
            "tags": list(_infer_tags(str(item["id"]), capability)),
            "live": False,
        }
        for item in existing_items
        if isinstance(item, dict) and item.get("id") and _is_usable_model(str(item["id"]), capability)
    }
    filtered_live = [mid for mid in live_ids if _is_usable_model(mid, capability)]
    if filtered_live:
        # When live relay responds, keep strictly live models so retired IDs never cause model_not_found
        by_id: dict[str, dict[str, Any]] = {}
        for model_id in filtered_live:
            if model_id in existing_by_id:
                by_id[model_id] = {**existing_by_id[model_id], "live": True}
            else:
                by_id[model_id] = {
                    "id": model_id,
                    "label": _friendly_label(model_id),
                    "tags": _infer_tags(model_id, capability),
                    "live": True,
                }
    else:
        by_id = existing_by_id

    return sorted(
        by_id.values(),
        key=lambda row: (0 if row["live"] else 1, 0 if "flagship" in row["tags"] else 1, row["id"]),
    )


def _probe_live_models() -> dict[str, list[str]]:
    if settings.APP_ENV == "test":
        return {}
    discovered: dict[str, list[str]] = {}
    for name, cfg in provider_registry.payload.get("providers", {}).items():
        api_key = getattr(settings, cfg.get("api_key_env", ""), "")
        base_url = getattr(settings, cfg.get("base_url_env", ""), "")
        if not api_key or not base_url:
            continue
        adapter = cfg.get("adapter")
        try:
            if adapter == "openai_compatible":
                ids = provider_service.llm(name).list_models(timeout_seconds=12.0)
                if ids:
                    discovered[name] = ids
            elif adapter == "openai_image_compatible":
                provider = OpenAIImageProvider(api_key=api_key, base_url=base_url, timeout_seconds=12.0)
                ids = provider.list_models()
                if ids:
                    discovered[name] = ids
        except Exception as exc:
            logger.warning("model_sync_provider_failed provider=%s err=%s", name, type(exc).__name__)
    return discovered


def _merge_user_providers_into_catalog(
    base_catalog: dict[str, Any],
    owner: str,
    *,
    force_sync: bool = False,
) -> dict[str, Any]:
    from models.orm import SessionLocal
    from services.user_providers import (
        _classify_url,
        list_enabled_user_providers_runtime,
        sync_user_provider_models,
    )

    user_providers = list_enabled_user_providers_runtime(owner)
    if not user_providers:
        return base_catalog

    if force_sync and settings.APP_ENV != "test":
        with SessionLocal() as db:
            for up in user_providers:
                if up.get("configured"):
                    try:
                        sync_user_provider_models(db, owner, up["id"])
                    except Exception:
                        pass
        user_providers = list_enabled_user_providers_runtime(owner)

    catalog = {
        **base_catalog,
        "llm_providers": [dict(p, source=p.get("source", "system")) for p in base_catalog.get("llm_providers", [])],
        "image_models": [dict(m, source=m.get("source", "system")) for m in base_catalog.get("image_models", [])],
    }

    user_llm_entries: list[dict[str, Any]] = []
    user_img_entries: list[dict[str, Any]] = []
    user_default_llm: tuple[str, str] | None = None
    user_default_img: str | None = None

    for up in user_providers:
        conn_type, conn_label, host = _classify_url(up["base_url"])
        models = list(up.get("models") or [])
        cap = up.get("capability", "llm")

        if cap in {"llm", "both"}:
            llm_models = [
                m for m in models
                if "image" not in (m.get("tags") or []) or cap == "llm"
            ]
            if not llm_models and up.get("default_model"):
                llm_models = [{"id": up["default_model"], "label": up["default_model"], "tags": ["llm"], "live": False}]
            user_llm_entries.append(
                {
                    "id": up["provider_key"],
                    "user_provider_id": up["id"],
                    "vendor": up["vendor"],
                    "source": "user",
                    "is_default": bool(up.get("is_default")),
                    "display_name": up["display_name"],
                    "configured": bool(up["configured"]),
                    "connection_type": conn_type,
                    "connection_label": f"我的 Key · {conn_label}",
                    "endpoint_host": host,
                    "default_model": up.get("default_model") or (llm_models[0]["id"] if llm_models else ""),
                    "models": llm_models,
                }
            )
            if up.get("is_default") and llm_models and user_default_llm is None:
                user_default_llm = (up["provider_key"], up.get("default_model") or llm_models[0]["id"])

        if cap in {"image", "both"}:
            img_models = [
                m for m in models
                if "image" in (m.get("tags") or []) or cap == "image"
            ]
            for item in img_models:
                user_img_entries.append(
                    {
                        **item,
                        "provider": up["provider_key"],
                        "source": "user",
                        "vendor": up["vendor"],
                        "connection_type": conn_type,
                        "connection_label": f"我的 Key · {conn_label}",
                        "endpoint_host": host,
                    }
                )
            if up.get("is_default") and img_models and user_default_img is None:
                user_default_img = img_models[0]["id"]

    # Place user's own configured providers at the very top so they take priority over host .env keys!
    catalog["llm_providers"] = user_llm_entries + catalog["llm_providers"]
    catalog["image_models"] = user_img_entries + catalog["image_models"]
    if user_default_llm is not None:
        catalog["default_provider"], catalog["default_model"] = user_default_llm
    if user_default_img is not None:
        catalog["default_image_model"] = user_default_img
    return catalog


def get_model_catalog(*, force_sync: bool = False, owner: str | None = None) -> dict[str, Any]:
    """Return full switchable LLM + Vision + Image model catalog (per-user providers merged first)."""
    base_catalog: dict[str, Any] | None = None
    if not force_sync:
        cached = redis_bus.get_raw(REDIS_CATALOG_KEY)
        if cached:
            try:
                base_catalog = json.loads(cached)
            except ValueError:
                base_catalog = None

    if base_catalog is None:
        static_data = _load_static_catalog()
        static_providers = static_data.get("providers") or {}
        live_map = _probe_live_models() if force_sync else {}

        status_map = provider_service.status()
        llm_providers: list[dict[str, Any]] = []
        image_models: list[dict[str, Any]] = []
        updated_yaml_providers: dict[str, Any] = dict(static_providers)

        for prov_name, prov_cfg in provider_registry.payload.get("providers", {}).items():
            capabilities = prov_cfg.get("capabilities", [])
            is_image = "image_generation" in capabilities
            cap_type = "image" if is_image else "llm"
            static_entry = static_providers.get(prov_name) or {}
            existing_models = list(static_entry.get("models") or [])
            default_model = getattr(settings, prov_cfg.get("model_env", ""), "") or static_entry.get("default_model", "")

            if default_model and not any(m.get("id") == default_model for m in existing_models):
                existing_models.insert(0, {"id": default_model, "label": default_model, "tags": _infer_tags(default_model, cap_type)})

            live_ids = live_map.get(prov_name, [])
            merged = _merge_provider_models(existing_models, live_ids, cap_type)
            base_url = getattr(settings, prov_cfg.get("base_url_env", ""), "")
            conn_type, conn_label, endpoint_host = _classify_connection(base_url)

            if live_ids:
                updated_yaml_providers[prov_name] = {
                    "display_name": prov_cfg.get("display_name", prov_name),
                    "capability": cap_type,
                    "default_model": default_model or live_ids[0],
                    "models": [{"id": m["id"], "label": m["label"], "tags": m["tags"]} for m in merged],
                }

            if is_image:
                for item in merged:
                    image_models.append(
                        {
                            **item,
                            "provider": prov_name,
                            "source": "system",
                            "connection_type": conn_type,
                            "connection_label": conn_label,
                            "endpoint_host": endpoint_host,
                        }
                    )
            else:
                llm_providers.append(
                    {
                        "id": prov_name,
                        "source": "system",
                        "display_name": prov_cfg.get("display_name", prov_name),
                        "configured": bool(status_map.get(prov_name, {}).get("configured")),
                        "connection_type": conn_type,
                        "connection_label": conn_label,
                        "endpoint_host": endpoint_host,
                        "default_model": default_model or (merged[0]["id"] if merged else ""),
                        "models": merged,
                    }
                )

        if live_map and settings.APP_ENV != "test":
            _save_static_catalog({"providers": updated_yaml_providers})

        base_catalog = {
            "synced_at": time.time(),
            "live_synced": bool(live_map),
            "default_provider": settings.DEFAULT_MODEL_PROVIDER,
            "default_model": getattr(settings, "OPENAI_MODEL", "gpt-6.3-astra"),
            "default_review_provider": settings.REVIEW_MODEL_PROVIDER,
            "default_review_model": getattr(settings, "OPENAI_REVIEW_MODEL", "gpt-6.3-astra"),
            "default_image_model": settings.GPT_IMAGE_MODEL,
            "llm_providers": llm_providers,
            "image_models": image_models,
        }
        redis_bus.set_raw(
            REDIS_CATALOG_KEY,
            json.dumps(base_catalog, ensure_ascii=False),
            ttl_seconds=settings.MODEL_CATALOG_CACHE_TTL_SECONDS,
        )

    if owner:
        return _merge_user_providers_into_catalog(base_catalog, owner, force_sync=force_sync)
    return base_catalog
