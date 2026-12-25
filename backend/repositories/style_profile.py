from __future__ import annotations

from sqlalchemy import select

from models.style_profile import StyleProfileModel
from .base import BaseRepository


class StyleProfileRepository(BaseRepository[StyleProfileModel]):
    model = StyleProfileModel

    def list_by_owner(self, owner: str) -> list[StyleProfileModel]:
        return list(
            self.db.scalars(
                select(StyleProfileModel)
                .where(StyleProfileModel.owner == owner)
                .order_by(StyleProfileModel.is_favorite.desc(), StyleProfileModel.updated_at.desc())
            ).all()
        )

    def get_by_owner(self, style_id: str, owner: str) -> StyleProfileModel | None:
        rec = self.get_by_id(style_id)
        if rec is None or rec.owner != owner:
            return None
        return rec
