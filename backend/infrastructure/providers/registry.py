from __future__ import annotations

from contextvars import ContextVar
import re

from config.settings import ProviderRegistry, Settings, provider_registry, settings

from .openai_compatible import OpenAICompatibleProvider
from .chat_model import RelayChatModel


current_provider_owner: ContextVar[str | None] = ContextVar("sonara_provider_owner", default=None)


class ProviderService:
    def __init__(self, registry: ProviderRegistry = provider_registry, runtime_settings: Settings = settings):
        self.registry = registry
        self.settings = runtime_settings

    @staticmethod
    def _effective_owner(owner: str | None) -> str | None:
        return owner or current_provider_owner.get()

    def _lookup_user_provider(self, provider_name: str, owner: str | None) -> dict | None:
        eff_owner = self._effective_owner(owner)
        if not eff_owner or not provider_name:
            return None
        from services.user_providers import get_user_provider_runtime

        return get_user_provider_runtime(eff_owner, provider_name)

    def status(self, owner: str | None = None) -> dict:
        base = dict(self.registry.public_status(self.settings))
        eff_owner = self._effective_owner(owner)
        if eff_owner:
            from services.user_providers import list_enabled_user_providers_runtime

            for up in list_enabled_user_providers_runtime(eff_owner):
                caps = []
                if up["capability"] in {"llm", "both"}:
                    caps.append("structured_generation")
                if up["capability"] in {"image", "both"}:
                    caps.append("image_generation")
                base[up["provider_key"]] = {
                    "display_name": up["display_name"],
                    "configured": bool(up["configured"]),
                    "capabilities": caps,
                    "source": "user",
                    "vendor": up["vendor"],
                }
        return base

    def is_configured(self, provider_name: str, *, owner: str | None = None) -> bool:
        user_prov = self._lookup_user_provider(provider_name, owner)
        if user_prov is not None:
            return bool(user_prov.get("api_key"))
        return bool(self.registry.public_status(self.settings).get(provider_name, {}).get("configured"))

    def llm(
        self,
        name: str | None = None,
        *,
        reasoning_effort: str | None = None,
        owner: str | None = None,
    ) -> OpenAICompatibleProvider:
        provider_name = name or self.settings.DEFAULT_MODEL_PROVIDER
        user_prov = self._lookup_user_provider(provider_name, owner)
        if user_prov is not None:
            wire_api = "responses" if user_prov.get("protocol") == "openai_responses" else "chat_completions"
            return OpenAICompatibleProvider(
                api_key=user_prov["api_key"],
                base_url=user_prov["base_url"],
                wire_api=wire_api,
                path_prefix="",
                reasoning_effort=(reasoning_effort or "").strip(),
                disable_response_storage=True,
                request_timeout_seconds=self.settings.LLM_REQUEST_TIMEOUT_SECONDS,
                transport_retries=self.settings.LLM_TRANSPORT_RETRIES,
            )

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
        owner: str | None = None,
    ) -> RelayChatModel:
        provider_name = name or self.settings.DEFAULT_MODEL_PROVIDER
        user_prov = self._lookup_user_provider(provider_name, owner)
        default_model = user_prov.get("default_model", "") if user_prov else self.model_name(provider_name)
        return RelayChatModel(
            model=(model or default_model).strip(),
            transport=self.llm(provider_name, reasoning_effort=reasoning_effort, owner=owner),
        )

    def model_name(self, name: str | None = None, *, review: bool = False, owner: str | None = None) -> str:
        provider_name = name or (self.settings.REVIEW_MODEL_PROVIDER if review else self.settings.DEFAULT_MODEL_PROVIDER)
        user_prov = self._lookup_user_provider(provider_name, owner)
        if user_prov is not None:
            return user_prov.get("default_model") or (user_prov["models"][0]["id"] if user_prov.get("models") else "")
        config = self.registry.payload["providers"][provider_name]
        env_name = config.get("review_model_env") if review else config.get("model_env")
        return getattr(self.settings, env_name)

    def model_options(self) -> list[dict[str, str]]:
        return self.registry.model_options(self.settings)

    def resolve_model(
        self,
        provider_name: str | None,
        model: str | None,
        *,
        owner: str | None = None,
    ) -> tuple[str, str]:
        selected_provider = provider_name or self.settings.DEFAULT_MODEL_PROVIDER
        user_prov = self._lookup_user_provider(selected_provider, owner)
        if user_prov is not None:
            if user_prov.get("capability") not in {"llm", "both"}:
                raise ValueError("所选自定义渠道仅用于生图，不能用于对话导演模型")
            selected_model = (model or user_prov.get("default_model") or "").strip()
            if not selected_model and user_prov.get("models"):
                selected_model = str(user_prov["models"][0].get("id") or "").strip()
            if not selected_model:
                raise ValueError("请先为该渠道配置或选择一个模型 ID")
            if not re.fullmatch(r"[A-Za-z0-9._:/@-]{1,160}", selected_model):
                raise ValueError("模型名称包含不支持的字符")
            return selected_provider, selected_model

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
