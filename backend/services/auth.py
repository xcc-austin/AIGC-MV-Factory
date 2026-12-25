from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from typing import Generator

from fastapi import HTTPException, Request, status
from sqlalchemy.orm import Session

from infrastructure.passwords import verify_admin_password
from models.auth_session import AuthSessionModel
from models.base import get_db
from repositories.auth_session import AuthSessionRepository


SESSION_COOKIE_NAME = "mv_factory_session"


def database_session() -> Generator[Session, None, None]:
    yield from get_db()


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def authenticate(username: str, password: str) -> bool:
    return verify_admin_password(username, password)


def create_session(db: Session, username: str) -> str:
    token = secrets.token_urlsafe(32)
    AuthSessionRepository(db).add(
        AuthSessionModel(
            id=_token_hash(token),
            username=username,
            expires_at=datetime.now(timezone.utc) + timedelta(hours=24),
        )
    )
    return token


def optional_user(request: Request, db: Session) -> str | None:
    token = request.cookies.get(SESSION_COOKIE_NAME)
    if not token:
        return None
    repo = AuthSessionRepository(db)
    record = repo.get_by_id(_token_hash(token))
    if record is None:
        return None
    expires = record.expires_at.replace(tzinfo=timezone.utc) if record.expires_at.tzinfo is None else record.expires_at
    if expires <= datetime.now(timezone.utc):
        repo.delete(record)
        return None
    return record.username


def require_user(request: Request, db: Session) -> str:
    user = optional_user(request, db)
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="登录已过期，请重新登录")
    return user


def revoke_session(request: Request, db: Session) -> None:
    token = request.cookies.get(SESSION_COOKIE_NAME)
    if not token:
        return
    repo = AuthSessionRepository(db)
    if record := repo.get_by_id(_token_hash(token)):
        repo.delete(record)
