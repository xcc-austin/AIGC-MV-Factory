from __future__ import annotations

from typing import Any

from pydantic import BaseModel


class UserProviderCreate(BaseModel):
    vendor: str = "custom"
    display_name: str = ""
    base_url: str = ""
    api_key: str = ""
    protocol: str = "openai_compatible"
    capability: str = "llm"
    default_model: str = ""
    models: list[Any] | None = None
    enabled: bool = True
    is_default: bool = False
    auto_sync: bool = True


class UserProviderUpdate(BaseModel):
    display_name: str | None = None
    base_url: str | None = None
    api_key: str | None = None
    protocol: str | None = None
    capability: str | None = None
    default_model: str | None = None
    models: list[Any] | None = None
    enabled: bool | None = None
    is_default: bool | None = None
