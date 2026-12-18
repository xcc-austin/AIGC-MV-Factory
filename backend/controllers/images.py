from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Request, status
from fastapi.responses import FileResponse

from domain.schemas import (
    GeneratedImage,
    ImageEditRequest,
    ImageGenerationRequest,
    ImageModelCatalog,
    ImageSession,
    ImageSessionCreate,
)
from services.auth import database_session, require_user
from services.image_generation import (
    create_image_session,
    delete_image_session,
    edit_image,
    generate_image,
    get_generated_image,
    image_path,
    list_available_image_models,
    list_generated_images,
    list_image_sessions,
    list_session_images,
)


router = APIRouter(prefix="/images", tags=["images"])


@router.get("", response_model=list[GeneratedImage])
def images(request: Request, db=Depends(database_session)):
    return list_generated_images(db, require_user(request, db))


@router.get("/models", response_model=ImageModelCatalog)
def image_models():
    return ImageModelCatalog(models=list_available_image_models())


@router.get("/sessions", response_model=list[ImageSession])
def image_sessions(request: Request, db=Depends(database_session)):
    return list_image_sessions(db, require_user(request, db))


@router.post("/sessions", response_model=ImageSession, status_code=status.HTTP_201_CREATED)
def create_session(payload: ImageSessionCreate, request: Request, db=Depends(database_session)):
    return create_image_session(db, require_user(request, db), payload)


@router.get("/sessions/{session_id}", response_model=list[GeneratedImage])
def session_images(session_id: str, request: Request, db=Depends(database_session)):
    return list_session_images(db, require_user(request, db), session_id)


@router.delete("/sessions/{session_id}")
def delete_session(session_id: str, request: Request, db=Depends(database_session)):
    delete_image_session(db, require_user(request, db), session_id)
    return {"ok": True}


@router.post("/generations", response_model=GeneratedImage, status_code=status.HTTP_201_CREATED)
def generation(payload: ImageGenerationRequest, request: Request, db=Depends(database_session)):
    return generate_image(db, require_user(request, db), payload)


@router.post("/edits", response_model=GeneratedImage, status_code=status.HTTP_201_CREATED)
def image_edit(payload: ImageEditRequest, request: Request, db=Depends(database_session)):
    return edit_image(db, require_user(request, db), payload)


@router.get("/{image_id}/content")
def image_content(image_id: UUID, request: Request, db=Depends(database_session)):
    record = get_generated_image(db, require_user(request, db), str(image_id))
    return FileResponse(
        image_path(record),
        media_type=f"image/{record.output_format}",
        filename=f"{record.id}.{record.output_format}",
        content_disposition_type="inline",
    )
