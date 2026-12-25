"""Backwards-compatible re-export of modular ORM entities under `models.*`."""
from __future__ import annotations

from .agent_session import AgentSessionModel, AgentSessionRecord
from .auth_session import AuthSessionModel, SessionRecord
from .base import Base, DB_URL, SessionLocal, engine, get_db, init_db, utc_now as _utc_now
from .image import (
    GeneratedImageModel,
    GeneratedImageRecord,
    ImageSessionItemModel,
    ImageSessionItemRecord,
    ImageSessionModel,
    ImageSessionRecord,
)
from .mv_job import MVJobModel, MVJobRecord
from .style_profile import StyleProfileModel, StyleProfileRecord
from .upload import UploadModel, UploadRecord
from .user_provider import UserProviderModel, UserProviderRecord

__all__ = [
    "Base",
    "DB_URL",
    "engine",
    "SessionLocal",
    "get_db",
    "init_db",
    "_utc_now",
    "AuthSessionModel",
    "SessionRecord",
    "UploadModel",
    "UploadRecord",
    "ImageSessionModel",
    "ImageSessionRecord",
    "GeneratedImageModel",
    "GeneratedImageRecord",
    "ImageSessionItemModel",
    "ImageSessionItemRecord",
    "StyleProfileModel",
    "StyleProfileRecord",
    "MVJobModel",
    "MVJobRecord",
    "AgentSessionModel",
    "AgentSessionRecord",
    "UserProviderModel",
    "UserProviderRecord",
]
