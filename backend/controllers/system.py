from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from config.settings import settings
from infrastructure.cache.redis_client import redis_bus
from infrastructure.mq.rabbitmq import rabbitmq_client
from infrastructure.providers.registry import provider_service
from services.auth import database_session, optional_user
from services.image_generation import is_image_provider_configured, list_available_image_models
from services.model_catalog import get_model_catalog
from skills.registry import skill_registry


router = APIRouter(tags=["system"])


@router.get("/health")
def health():
    return {"status": "ok", "service": "aigc-mv-factory"}


@router.get("/system/status")
def system_status(request: Request, db=Depends(database_session)):
    owner = optional_user(request, db)
    catalog = get_model_catalog(force_sync=False, owner=owner)
    return {
        "runtime": settings.AGENT_RUNTIME,
        "queue_dispatch_mode": settings.QUEUE_DISPATCH_MODE,
        "redis": redis_bus.health(),
        "rabbitmq": rabbitmq_client.health(),
        "providers": provider_service.status(owner=owner),
        "model_options": provider_service.model_options(),
        "model_catalog": catalog,
        "image_provider_configured": is_image_provider_configured(owner=owner),
        "image_models": [item["id"] for item in catalog.get("image_models", [])] or list_available_image_models(),
        "agent_skills": skill_registry.list_public(),
    }


@router.get("/system/skills")
def list_skills():
    return skill_registry.list_public()
