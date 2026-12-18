from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from domain.schemas import AuthStatus, LoginRequest
from services.auth import (
    SESSION_COOKIE_NAME,
    authenticate,
    create_session,
    database_session,
    optional_user,
    revoke_session,
)


router = APIRouter(prefix="/auth", tags=["auth"])


@router.get("/me", response_model=AuthStatus)
def me(request: Request, db=Depends(database_session)):
    user = optional_user(request, db)
    return AuthStatus(authenticated=user is not None, username=user)


@router.post("/login", response_model=AuthStatus)
def login(payload: LoginRequest, response: Response, db=Depends(database_session)):
    if not authenticate(payload.username, payload.password):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="用户名或密码错误")
    token = create_session(db, payload.username)
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        httponly=True,
        samesite="lax",
        max_age=86400,
    )
    return AuthStatus(authenticated=True, username=payload.username)


@router.post("/logout")
def logout(request: Request, response: Response, db=Depends(database_session)):
    revoke_session(request, db)
    response.delete_cookie(SESSION_COOKIE_NAME)
    return {"ok": True}
