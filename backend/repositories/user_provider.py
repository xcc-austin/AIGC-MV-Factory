from __future__ import annotations

from sqlalchemy import select

from models.user_provider import UserProviderModel
from .base import BaseRepository


class UserProviderRepository(BaseRepository[UserProviderModel]):
    model = UserProviderModel

    def list_by_owner(self, owner: str, *, enabled_only: bool = False) -> list[UserProviderModel]:
        stmt = select(UserProviderModel).where(UserProviderModel.owner == owner)
        if enabled_only:
            stmt = stmt.where(UserProviderModel.enabled.is_(True))
        stmt = stmt.order_by(UserProviderModel.is_default.desc(), UserProviderModel.created_at.asc())
        return list(self.db.scalars(stmt).all())

    def get_by_owner(self, provider_id: str, owner: str) -> UserProviderModel | None:
        rec = self.get_by_id(provider_id)
        if rec is None or rec.owner != owner:
            return None
        return rec

    def get_enabled_by_key_or_id(self, owner: str, provider_key_or_id: str) -> UserProviderModel | None:
        return self.db.scalars(
            select(UserProviderModel).where(
                UserProviderModel.owner == owner,
                UserProviderModel.enabled.is_(True),
                (UserProviderModel.provider_key == provider_key_or_id) | (UserProviderModel.id == provider_key_or_id),
            )
        ).first()

    def list_defaults_by_owner(self, owner: str) -> list[UserProviderModel]:
        return list(
            self.db.scalars(
                select(UserProviderModel).where(
                    UserProviderModel.owner == owner,
                    UserProviderModel.is_default.is_(True),
                )
            ).all()
        )
