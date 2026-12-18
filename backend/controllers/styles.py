from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Request, status

from domain.schemas import StyleProfile, StyleProfileCreate, StyleProfileUpdate
from services.auth import database_session, require_user
from services.styles import create_style, delete_style, get_style, list_styles, update_style


router = APIRouter(prefix="/styles", tags=["styles"])


@router.get("", response_model=list[StyleProfile])
def styles(request: Request, db=Depends(database_session)):
    return list_styles(db, require_user(request, db))


@router.post("", response_model=StyleProfile, status_code=status.HTTP_201_CREATED)
def create(payload: StyleProfileCreate, request: Request, db=Depends(database_session)):
    return create_style(db, require_user(request, db), payload)


@router.get("/{style_id}", response_model=StyleProfile)
def detail(style_id: UUID, request: Request, db=Depends(database_session)):
    return get_style(db, require_user(request, db), str(style_id))


@router.patch("/{style_id}", response_model=StyleProfile)
def patch(style_id: UUID, payload: StyleProfileUpdate, request: Request, db=Depends(database_session)):
    return update_style(db, require_user(request, db), str(style_id), payload)


@router.delete("/{style_id}")
def remove(style_id: UUID, request: Request, db=Depends(database_session)):
    delete_style(db, require_user(request, db), str(style_id))
    return {"ok": True}
