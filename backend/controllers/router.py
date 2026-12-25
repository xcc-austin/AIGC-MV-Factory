from __future__ import annotations

from fastapi import APIRouter

from .agent_chat import router as agent_chat_router
from .auth import router as auth_router
from .images import router as images_router
from .jobs import router as jobs_router
from .models import router as models_router
from .skills import router as skills_router
from .styles import router as styles_router
from .system import router as system_router
from .uploads import router as uploads_router
from .user_providers import router as user_providers_router


api_router = APIRouter(prefix="/api")
api_router.include_router(system_router)
api_router.include_router(auth_router)
api_router.include_router(models_router)
api_router.include_router(user_providers_router)
api_router.include_router(agent_chat_router)
api_router.include_router(uploads_router)
api_router.include_router(styles_router)
api_router.include_router(skills_router)
api_router.include_router(images_router)
api_router.include_router(jobs_router)
