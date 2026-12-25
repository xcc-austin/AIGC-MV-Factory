from __future__ import annotations

from sqlalchemy import select

from models.upload import UploadModel
from .base import BaseRepository


class UploadRepository(BaseRepository[UploadModel]):
    model = UploadModel

    def list_by_owner(self, owner: str, *, kind: str | None = None) -> list[UploadModel]:
        stmt = select(UploadModel).where(UploadModel.owner == owner)
        if kind:
            stmt = stmt.where(UploadModel.kind == kind)
        stmt = stmt.order_by(UploadModel.created_at.desc())
        return list(self.db.scalars(stmt).all())

    def get_by_owner(self, upload_id: str, owner: str) -> UploadModel | None:
        rec = self.get_by_id(upload_id)
        if rec is None or rec.owner != owner:
            return None
        return rec
