from __future__ import annotations

from sqlalchemy import delete, select

from models.image import GeneratedImageModel, ImageSessionItemModel, ImageSessionModel
from .base import BaseRepository


class ImageRepository(BaseRepository[GeneratedImageModel]):
    model = GeneratedImageModel

    def list_images_by_owner(self, owner: str) -> list[GeneratedImageModel]:
        return list(
            self.db.scalars(
                select(GeneratedImageModel)
                .where(GeneratedImageModel.owner == owner)
                .order_by(GeneratedImageModel.created_at.desc())
            ).all()
        )

    def list_images_by_ids(self, image_ids: list[str]) -> list[GeneratedImageModel]:
        if not image_ids:
            return []
        return list(
            self.db.scalars(select(GeneratedImageModel).where(GeneratedImageModel.id.in_(image_ids))).all()
        )

    def get_image_by_owner(self, image_id: str, owner: str) -> GeneratedImageModel | None:
        rec = self.get_by_id(image_id)
        if rec is None or rec.owner != owner:
            return None
        return rec

    def delete_images_by_ids(self, image_ids: list[str], *, commit: bool = False) -> None:
        if not image_ids:
            return
        self.db.execute(delete(GeneratedImageModel).where(GeneratedImageModel.id.in_(image_ids)))
        if commit:
            self.db.commit()

    # ---------- Image Sessions ----------

    def list_sessions_by_owner(self, owner: str) -> list[ImageSessionModel]:
        return list(
            self.db.scalars(
                select(ImageSessionModel)
                .where(ImageSessionModel.owner == owner)
                .order_by(ImageSessionModel.updated_at.desc())
            ).all()
        )

    def get_session_by_owner(self, session_id: str, owner: str) -> ImageSessionModel | None:
        rec = self.db.get(ImageSessionModel, session_id)
        if rec is None or rec.owner != owner:
            return None
        return rec

    def add_session(self, session: ImageSessionModel, *, commit: bool = True) -> ImageSessionModel:
        self.db.add(session)
        if commit:
            self.db.commit()
            self.db.refresh(session)
        return session

    def delete_session(self, session: ImageSessionModel, *, commit: bool = True) -> None:
        self.db.delete(session)
        if commit:
            self.db.commit()

    # ---------- Session Items ----------

    def list_items_by_session_ids(self, session_ids: list[str]) -> list[ImageSessionItemModel]:
        if not session_ids:
            return []
        return list(
            self.db.scalars(
                select(ImageSessionItemModel).where(ImageSessionItemModel.session_id.in_(session_ids))
            ).all()
        )

    def list_items_by_image_ids(self, image_ids: list[str]) -> list[ImageSessionItemModel]:
        if not image_ids:
            return []
        return list(
            self.db.scalars(
                select(ImageSessionItemModel).where(ImageSessionItemModel.image_id.in_(image_ids))
            ).all()
        )

    def list_items_for_session(self, session_id: str) -> list[ImageSessionItemModel]:
        return list(
            self.db.scalars(
                select(ImageSessionItemModel)
                .where(ImageSessionItemModel.session_id == session_id)
                .order_by(ImageSessionItemModel.created_at.desc())
            ).all()
        )

    def add_session_item(self, item: ImageSessionItemModel, *, commit: bool = False) -> ImageSessionItemModel:
        self.db.add(item)
        if commit:
            self.db.commit()
            self.db.refresh(item)
        return item

    def delete_items_by_session_id(self, session_id: str, *, commit: bool = False) -> None:
        self.db.execute(delete(ImageSessionItemModel).where(ImageSessionItemModel.session_id == session_id))
        if commit:
            self.db.commit()
