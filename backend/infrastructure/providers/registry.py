from __future__ import annotations

import re

from config.settings import ProviderRegistry, Settings, provider_registry, settings

from .openai_compatible import OpenAICompatibleProvider
from .chat_model import RelayChatModel


class ProviderService:
    def __init__(self, registry: ProviderRegistry = provider_registry, runtime_settings: Settings = settings):
        self.registry = registry
        self.settings = runtime_settings

    def status(self) -> dict:
        return self.registry.public_status(self.settings)

    def llm(self, name: str | None = None, *, reasoning_effort: str | None = None) -> OpenAICompatibleProvider:
        provider_name = name or self.settings.DEFAULT_MODEL_PROVIDER
        config = self.registry.payload["providers"][provider_name]
        api_key = getattr(self.settings, config["api_key_env"], "")
        if not api_key:
            raise RuntimeError(f"Provider {provider_name} is not configured")
        resolved_effort = (
            reasoning_effort.strip()
            if reasoning_effort and reasoning_effort.strip()
            else getattr(self.settings, config.get("reasoning_effort_env", ""), "")
        )
        disable_response_storage = bool(getattr(self.settings, config.get("disable_response_storage_env", ""), True))
        return OpenAICompatibleProvider(
            api_key=api_key,
            base_url=getattr(self.settings, config["base_url_env"]),
            wire_api=config["wire_api"],
            path_prefix=config.get("path_prefix", ""),
            reasoning_effort=resolved_effort,
            disable_response_storage=disable_response_storage,
            request_timeout_seconds=self.settings.LLM_REQUEST_TIMEOUT_SECONDS,
            transport_retries=self.settings.LLM_TRANSPORT_RETRIES,
        )

    def chat_model(
        self,
        name: str | None = None,
        model: str | None = None,
        *,
        reasoning_effort: str | None = None,
    ) -> RelayChatModel:
        provider_name = name or self.settings.DEFAULT_MODEL_PROVIDER
        return RelayChatModel(
            model=(model or self.model_name(provider_name)).strip(),
            transport=self.llm(provider_name, reasoning_effort=reasoning_effort),
        )

    def model_name(self, name: str | None = None, *, review: bool = False) -> str:
        provider_name = name or (self.settings.REVIEW_MODEL_PROVIDER if review else self.settings.DEFAULT_MODEL_PROVIDER)
        config = self.registry.payload["providers"][provider_name]
        env_name = config.get("review_model_env") if review else config.get("model_env")
        return getattr(self.settings, env_name)

    def model_options(self) -> list[dict[str, str]]:
        return self.registry.model_options(self.settings)

    def resolve_model(self, provider_name: str | None, model: str | None) -> tuple[str, str]:
        selected_provider = provider_name or self.settings.DEFAULT_MODEL_PROVIDER
        config = self.registry.payload.get("providers", {}).get(selected_provider)
        if config is None:
            raise ValueError("所选模型供应商不存在")
        if "structured_generation" not in config.get("capabilities", []):
            raise ValueError("所选服务不能用于导演文本模型")
        if self.settings.AGENT_RUNTIME == "provider" and not getattr(self.settings, config.get("api_key_env", ""), ""):
            raise ValueError("所选模型供应商尚未配置可用密钥")
        selected_model = (model or self.model_name(selected_provider)).strip()
        if not re.fullmatch(r"[A-Za-z0-9._:/-]{1,160}", selected_model):
            raise ValueError("模型名称只能包含字母、数字、点、下划线、斜线、冒号或连字符")
        return selected_provider, selected_model


provider_service = ProviderService()
