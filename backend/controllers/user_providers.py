from __future__ import annotations

from fastapi import APIRouter, Depends, Request, status

from schemas.user_provider import UserProviderCreate, UserProviderUpdate
from services.auth import database_session, require_user
from services.user_providers import (
    create_user_provider,
    delete_user_provider,
    list_user_providers,
    list_vendor_presets,
    sync_user_provider_models,
    test_user_provider,
    update_user_provider,
)


router = APIRouter(prefix="/user-providers", tags=["user-providers"])


@router.get("/presets")
def get_presets():
    return {"presets": list_vendor_presets()}


@router.get("")
def get_my_providers(request: Request, db=Depends(database_session)):
    owner = require_user(request, db)
    return {"providers": list_user_providers(db, owner)}


@router.post("", status_code=status.HTTP_201_CREATED)
def add_provider(payload: UserProviderCreate, request: Request, db=Depends(database_session)):
    owner = require_user(request, db)
    return create_user_provider(db, owner, payload.model_dump())


@router.patch("/{provider_id}")
def edit_provider(provider_id: str, payload: UserProviderUpdate, request: Request, db=Depends(database_session)):
    owner = require_user(request, db)
    return update_user_provider(db, owner, provider_id, payload.model_dump(exclude_none=True))


@router.delete("/{provider_id}")
def remove_provider(provider_id: str, request: Request, db=Depends(database_session)):
    owner = require_user(request, db)
    delete_user_provider(db, owner, provider_id)
    return {"ok": True}


@router.post("/{provider_id}/sync")
def sync_provider(provider_id: str, request: Request, db=Depends(database_session)):
    owner = require_user(request, db)
    return sync_user_provider_models(db, owner, provider_id)


@router.post("/{provider_id}/test")
def test_provider(provider_id: str, request: Request, db=Depends(database_session)):
    owner = require_user(request, db)
    return test_user_provider(db, owner, provider_id)
