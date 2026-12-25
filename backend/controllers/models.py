from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from services.auth import database_session, optional_user, require_user
from services.model_catalog import get_model_catalog


router = APIRouter(prefix="/models", tags=["models"])


@router.get("")
def list_models(request: Request, db=Depends(database_session)):
    owner = optional_user(request, db)
    return get_model_catalog(force_sync=False, owner=owner)


@router.post("/sync")
def sync_models(request: Request, db=Depends(database_session)):
    owner = require_user(request, db)
    return get_model_catalog(force_sync=True, owner=owner)
