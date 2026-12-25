from __future__ import annotations

from models.auth_session import AuthSessionModel
from .base import BaseRepository


class AuthSessionRepository(BaseRepository[AuthSessionModel]):
    model = AuthSessionModel
