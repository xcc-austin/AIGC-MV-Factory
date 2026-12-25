from __future__ import annotations

from uuid import UUID

from pydantic import BaseModel


class UploadReference(BaseModel):
    id: UUID
    filename: str
    media_type: str
    kind: str
    size_bytes: int
    content_url: str
