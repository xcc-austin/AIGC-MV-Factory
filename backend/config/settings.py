from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml
from pydantic_settings import BaseSettings, SettingsConfigDict


ROOT_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=ROOT_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    APP_ENV: str = "development"
    DEFAULT_MODEL_PROVIDER: str = "openai"
    REVIEW_MODEL_PROVIDER: str = "openai"
    AGENT_RUNTIME: str = "local"

    DATABASE_URL: str = "sqlite:///./workspace/mv_factory.db"
    LANGGRAPH_CHECKPOINT_URL: str = ""

    REDIS_URL: str = "redis://localhost:6379/0"
    RABBITMQ_URL: str = "amqp://mvfactory:mvfactory@localhost:5672/"
    QUEUE_DISPATCH_MODE: str = "rabbitmq"  # "rabbitmq" | "inline"

    INTERNAL_WORKER_TOKEN: str = "mv-factory-dev-worker-token"
    SESSION_SECRET: str = "mv-factory-local-dev-secret"
    ADMIN_USERNAME: str = "director"
    ADMIN_PASSWORD: str = "director"

    OPENAI_API_KEY: str = ""
    OPENAI_BASE_URL: str = ""
    OPENAI_MODEL: str = "gpt-6.3-astra"
    OPENAI_REVIEW_MODEL: str = "gpt-6.3-astra"
    OPENAI_REASONING_EFFORT: str = "xhigh"
    OPENAI_DISABLE_RESPONSE_STORAGE: bool = True
    LLM_REQUEST_TIMEOUT_SECONDS: float = 300
    LLM_TRANSPORT_RETRIES: int = 1

    DEEPSEEK_API_KEY: str = ""
    DEEPSEEK_BASE_URL: str = "https://api.deepseek.com"
    DEEPSEEK_MODEL: str = "deepseek-v4-pro"
    DEEPSEEK_REVIEW_MODEL: str = "deepseek-v4-pro"

    GPT_IMAGE_API_KEY: str = ""
    GPT_IMAGE_BASE_URL: str = ""
    GPT_IMAGE_MODEL: str = "gpt-image-2.6"
    GPT_IMAGE_MODELS: str = (
        "gpt-image-2.6,gpt-image-2.6-flare,gpt-image-2.6-sunburst,"
        "gpt-image-2.5,gpt-image-2.5-flare,gpt-image-2.5-sunburst,gpt-image-2"
    )

    MODEL_CATALOG_CACHE_TTL_SECONDS: int = 600
    MV_DEFAULT_FPS: int = 30
    MV_MAX_QA_RETRIES: int = 2
    MV_MAX_AUDIO_DURATION_SEC: float = 600.0

    @property
    def langgraph_checkpoint_url(self) -> str:
        if self.LANGGRAPH_CHECKPOINT_URL:
            return self.LANGGRAPH_CHECKPOINT_URL
        return self.DATABASE_URL.replace("postgresql+psycopg://", "postgresql://", 1).replace(
            "postgresql+psycopg2://", "postgresql://", 1
        )


def load_provider_registry(path: Path | None = None) -> "ProviderRegistry":
    registry_path = path or ROOT_DIR / "backend" / "config" / "providers.yaml"
    return ProviderRegistry(yaml.safe_load(registry_path.read_text(encoding="utf-8")))


class ProviderRegistry:
    def __init__(self, payload: dict[str, Any]):
        self.payload = payload

    def public_status(self, runtime_settings: Settings) -> dict[str, dict[str, Any]]:
        result: dict[str, dict[str, Any]] = {}
        for name, config in self.payload.get("providers", {}).items():
            key_env = config.get("api_key_env", "")
            result[name] = {
                "display_name": config.get("display_name", name),
                "adapter": config.get("adapter"),
                "wire_api": config.get("wire_api"),
                "capabilities": config.get("capabilities", []),
                "configured": bool(getattr(runtime_settings, key_env, "")),
            }
        return result

    def model_options(self, runtime_settings: Settings) -> list[dict[str, str]]:
        options: list[dict[str, str]] = []
        for name, config in self.payload.get("providers", {}).items():
            if "structured_generation" not in config.get("capabilities", []):
                continue
            if not getattr(runtime_settings, config.get("api_key_env", ""), ""):
                continue
            model_env = config.get("model_env", "")
            model = getattr(runtime_settings, model_env, "")
            if model:
                options.append(
                    {
                        "id": name,
                        "label": config.get("display_name", name),
                        "default_model": model,
                    }
                )
        return options


settings = Settings()
provider_registry = load_provider_registry()
