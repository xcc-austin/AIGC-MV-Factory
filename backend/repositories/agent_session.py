from __future__ import annotations

from sqlalchemy import select

from models.agent_session import AgentSessionModel
from .base import BaseRepository


class AgentSessionRepository(BaseRepository[AgentSessionModel]):
    model = AgentSessionModel

    def list_by_owner(self, owner: str) -> list[AgentSessionModel]:
        return list(
            self.db.scalars(
                select(AgentSessionModel)
                .where(AgentSessionModel.owner == owner)
                .order_by(AgentSessionModel.updated_at.desc())
            ).all()
        )

    def get_by_owner(self, session_id: str, owner: str) -> AgentSessionModel | None:
        rec = self.get_by_id(session_id)
        if rec is None or rec.owner != owner:
            return None
        return rec
