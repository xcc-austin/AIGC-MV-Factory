from __future__ import annotations

from sqlalchemy import select

from models.mv_job import MVJobModel
from .base import BaseRepository


class MVJobRepository(BaseRepository[MVJobModel]):
    model = MVJobModel

    def list_by_owner(self, owner: str) -> list[MVJobModel]:
        return list(
            self.db.scalars(
                select(MVJobModel)
                .where(MVJobModel.owner == owner)
                .order_by(MVJobModel.created_at.desc())
            ).all()
        )

    def get_by_owner(self, job_id: str, owner: str) -> MVJobModel | None:
        rec = self.get_by_id(job_id)
        if rec is None or rec.owner != owner:
            return None
        return rec
