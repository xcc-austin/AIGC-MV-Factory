from __future__ import annotations

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, status
from pydantic import BaseModel, Field

from services.auth import database_session, require_user
from skills.registry import skill_registry


router = APIRouter(prefix="/skills", tags=["skills"])


class SkillUpsertPayload(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    version: str = Field(default="1.0.0", max_length=32)
    category: str = Field(default="custom", max_length=40)
    badge: str = Field(default="New", max_length=16)
    description: str = Field(min_length=1, max_length=400)
    body: str = Field(min_length=1, max_length=32000)
    enabled: bool = True


class SkillPatchPayload(BaseModel):
    version: str | None = None
    category: str | None = None
    badge: str | None = None
    description: str | None = None
    body: str | None = None
    enabled: bool | None = None


@router.get("")
def list_skills(request: Request, db=Depends(database_session)):
    require_user(request, db)
    return skill_registry.list_public(include_body=True)


@router.post("", status_code=status.HTTP_201_CREATED)
def create_skill(payload: SkillUpsertPayload, request: Request, db=Depends(database_session)):
    require_user(request, db)
    try:
        return skill_registry.save_custom_skill(
            name=payload.name,
            version=payload.version,
            category=payload.category,
            badge=payload.badge,
            description=payload.description,
            body=payload.body,
            enabled=payload.enabled,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/import", status_code=status.HTTP_201_CREATED)
async def import_skill(
    request: Request,
    file: UploadFile = File(...),
    db=Depends(database_session),
):
    require_user(request, db)
    filename = file.filename or "custom.skill"
    if not filename.lower().endswith((".skill", ".md", ".markdown", ".txt")):
        raise HTTPException(status_code=415, detail="请导入 .skill / .md / .markdown / .txt 格式的 Skill 文件")
    raw = (await file.read(128 * 1024)).decode("utf-8", errors="replace")
    if not raw.strip():
        raise HTTPException(status_code=422, detail="导入的 Skill 文件不能为空")
    try:
        return skill_registry.import_skill_file(filename, raw)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.patch("/{name}")
def update_skill(name: str, payload: SkillPatchPayload, request: Request, db=Depends(database_session)):
    require_user(request, db)
    existing = skill_registry.get(name)
    if existing is None:
        raise HTTPException(status_code=404, detail="Skill 不存在")
    try:
        return skill_registry.save_custom_skill(
            name=existing.name,
            version=payload.version if payload.version is not None else existing.version,
            category=payload.category if payload.category is not None else existing.category,
            badge=payload.badge if payload.badge is not None else existing.badge,
            description=payload.description if payload.description is not None else existing.description,
            body=payload.body if payload.body is not None else existing.body,
            enabled=payload.enabled if payload.enabled is not None else existing.enabled,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.delete("/{name}")
def delete_skill(name: str, request: Request, db=Depends(database_session)):
    require_user(request, db)
    deleted = skill_registry.delete_custom_skill(name)
    if not deleted:
        raise HTTPException(status_code=400, detail="内置 .skill 不可删除（可停用或另存覆盖），仅支持删除自定义 Skill")
    return {"ok": True}
