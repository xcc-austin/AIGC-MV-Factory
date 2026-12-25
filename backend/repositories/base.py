from __future__ import annotations

from typing import Generic, TypeVar

from sqlalchemy.orm import Session

from models.base import Base


ModelT = TypeVar("ModelT", bound=Base)


class BaseRepository(Generic[ModelT]):
    """Generic SQLAlchemy Repository providing standard CRUD persistence primitives."""

    model: type[ModelT]

    def __init__(self, db: Session) -> None:
        self.db = db

    def get_by_id(self, entity_id: str) -> ModelT | None:
        return self.db.get(self.model, entity_id)

    def add(self, entity: ModelT, *, commit: bool = True) -> ModelT:
        self.db.add(entity)
        if commit:
            self.db.commit()
            self.db.refresh(entity)
        return entity

    def save(self, entity: ModelT, *, commit: bool = True) -> ModelT:
        if commit:
            self.db.commit()
            self.db.refresh(entity)
        return entity

    def delete(self, entity: ModelT, *, commit: bool = True) -> None:
        self.db.delete(entity)
        if commit:
            self.db.commit()
