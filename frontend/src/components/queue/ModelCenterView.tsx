import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  Trash2,
  Wifi,
  X,
  XCircle,
} from "lucide-react";
import { useToast } from "@/components/common/ToastProvider";
import { api } from "@/lib/api";
import type { ModelCatalog, SystemStatus, UserProvider, VendorPreset } from "@/lib/types";

interface Props {
  system: SystemStatus | null;
  modelCatalog: ModelCatalog | null;
  onCatalogSynced: (catalog: ModelCatalog) => void;
}

const TAG_ZH: Record<string, { label: string; cls: string }> = {
  flagship: { label: "旗舰", cls: "bg-sky-50 text-sky-700 border-sky-200/80" },
  code: { label: "代码", cls: "bg-indigo-50 text-indigo-700 border-indigo-200/80" },
  vision: { label: "视觉", cls: "bg-cyan-50 text-cyan-700 border-cyan-200/80" },
  fast: { label: "极速", cls: "bg-emerald-50 text-emerald-700 border-emerald-200/80" },
  new: { label: "最新", cls: "bg-blue-50 text-blue-700 border-blue-200/80" },
  review: { label: "审校", cls: "bg-violet-50 text-violet-700 border-violet-200/80" },
  cinematic: { label: "电影光影", cls: "bg-sky-50 text-sky-700 border-sky-200/80" },
  vibrant: { label: "高饱和", cls: "bg-amber-50 text-amber-700 border-amber-200/80" },
};

const VENDOR_BADGE: Record<string, { letter: string; gradient: string }> = {
  openai: { letter: "O", gradient: "from-[#0052FF] to-sky-400" },
  anthropic: { letter: "C", gradient: "from-amber-600 to-orange-500" },
  google: { letter: "G", gradient: "from-sky-500 to-blue-600" },
  deepseek: { letter: "D", gradient: "from-blue-600 to-indigo-500" },
  qwen: { letter: "Q", gradient: "from-violet-600 to-indigo-500" },
  kimi: { letter: "K", gradient: "from-slate-800 to-slate-600" },
  zhipu: { letter: "Z", gradient: "from-cyan-600 to-blue-500" },
  xai: { letter: "X", gradient: "from-zinc-900 to-zinc-700" },
  volcengine: { letter: "V", gradient: "from-blue-500 to-cyan-500" },
  openrouter: { letter: "R", gradient: "from-emerald-500 to-teal-500" },
  siliconflow: { letter: "S", gradient: "from-purple-600 to-fuchsia-500" },
  custom: { letter: "+", gradient: "from-slate-800 to-sky-600" },
};

const CAPABILITY_OPTIONS = [
  { id: "llm", label: "对话与代码" },
  { id: "both", label: "对话与生图" },
  { id: "image", label: "图像生成" },
] as const;

const PROTOCOL_OPTIONS = [
  { id: "openai_compatible", label: "OpenAI 兼容" },
  { id: "openai_responses", label: "OpenAI Responses" },
  { id: "anthropic", label: "Anthropic 原生" },
] as const;

interface ProviderFormState {
  id: string | null;
  vendor: string;
  display_name: string;
  base_url: string;
  api_key: string;
  protocol: string;
  capability: string;
  default_model: string;
  is_default: boolean;
  auto_sync: boolean;
}

const EMPTY_FORM: ProviderFormState = {
  id: null,
  vendor: "custom",
  display_name: "",
  base_url: "https://",
  api_key: "",
  protocol: "openai_compatible",
  capability: "both",
  default_model: "",
  is_default: true,
  auto_sync: true,
};

export const ModelCenterView: React.FC<Props> = ({ system, modelCatalog, onCatalogSynced }) => {
  const { notify } = useToast();
  const [subTab, setSubTab] = useState<"vendors" | "catalog">("vendors");
  const [presets, setPresets] = useState<VendorPreset[]>([]);
  const [userProviders, setUserProviders] = useState<UserProvider[]>([]);
  const [loadingProviders, setLoadingProviders] = useState(true);

  const [syncingAll, setSyncingAll] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<ProviderFormState>(EMPTY_FORM);
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadUserProviders = useCallback(async () => {
    setLoadingProviders(true);
    try {
      const [presetRes, provRes] = await Promise.all([api.listVendorPresets(), api.listUserProviders()]);
      setPresets(presetRes.presets || []);
      setUserProviders(provRes.providers || []);
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setLoadingProviders(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadUserProviders();
  }, [loadUserProviders]);

  const refreshGlobalCatalog = useCallback(async () => {
    try {
      const fresh = await api.getModels();
      onCatalogSynced(fresh);
    } catch {
      // ignore
    }
  }, [onCatalogSynced]);

  const openPresetModal = (preset: VendorPreset) => {
    setForm({
      id: null,
      vendor: preset.vendor,
      display_name: preset.vendor === "custom" ? "" : preset.name,
      base_url: preset.default_base_url,
      api_key: "",
      protocol: preset.protocol || "openai_compatible",
      capability: preset.capability || "llm",
      default_model: preset.default_model || "",
      is_default: userProviders.length === 0,
      auto_sync: true,
    });
    setShowKey(false);
    setModalOpen(true);
  };

  const openEditModal = (prov: UserProvider) => {
    setForm({
      id: prov.id,
      vendor: prov.vendor,
      display_name: prov.display_name,
      base_url: prov.base_url,
      api_key: "",
      protocol: prov.protocol,
      capability: prov.capability,
      default_model: prov.default_model,
      is_default: prov.is_default,
      auto_sync: false,
    });
    setShowKey(false);
    setModalOpen(true);
  };

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.display_name.trim()) {
      notify("请填写渠道名称", "error");
      return;
    }
    if (!form.base_url.trim().startsWith("http")) {
      notify("请填写有效的接口地址", "error");
      return;
    }
    if (!form.id && !form.api_key.trim()) {
      notify("请填写 API Key", "error");
      return;
    }

    setSaving(true);
    try {
      if (form.id) {
        await api.updateUserProvider(form.id, {
          display_name: form.display_name.trim(),
          base_url: form.base_url.trim(),
          ...(form.api_key.trim() ? { api_key: form.api_key.trim() } : {}),
          protocol: form.protocol,
          capability: form.capability,
          default_model: form.default_model.trim(),
          is_default: form.is_default,
        });
        notify(`已更新「${form.display_name.trim()}」`, "success");
      } else {
        const created = await api.createUserProvider({
          vendor: form.vendor,
          display_name: form.display_name.trim(),
          base_url: form.base_url.trim(),
          api_key: form.api_key.trim(),
          protocol: form.protocol,
          capability: form.capability,
          default_model: form.default_model.trim(),
          enabled: true,
          is_default: form.is_default,
          auto_sync: form.auto_sync,
        });
        notify(`已接入「${created.display_name}」· ${created.models.length} 款模型`, "success");
      }
      setModalOpen(false);
      await Promise.all([loadUserProviders(), refreshGlobalCatalog()]);
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setSaving(false);
    }
  };

  const handleTestProvider = async (prov: UserProvider) => {
    setBusyId(`test:${prov.id}`);
    try {
      const res = await api.testUserProvider(prov.id);
      setUserProviders((prev) => prev.map((p) => (p.id === prov.id ? res.provider : p)));
      notify(res.message, res.ok ? "success" : "error");
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleSyncProvider = async (prov: UserProvider) => {
    setBusyId(`sync:${prov.id}`);
    try {
      const updated = await api.syncUserProvider(prov.id);
      setUserProviders((prev) => prev.map((p) => (p.id === prov.id ? updated : p)));
      await refreshGlobalCatalog();
      notify(`「${updated.display_name}」已同步 ${updated.models.length} 款最新模型`, "success");
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleSetDefault = async (prov: UserProvider) => {
    setBusyId(`def:${prov.id}`);
    try {
      await api.updateUserProvider(prov.id, { is_default: true, enabled: true });
      await Promise.all([loadUserProviders(), refreshGlobalCatalog()]);
      notify(`已将「${prov.display_name}」设为默认渠道`, "success");
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleEnabled = async (prov: UserProvider) => {
    setBusyId(`tog:${prov.id}`);
    try {
      await api.updateUserProvider(prov.id, { enabled: !prov.enabled });
      await Promise.all([loadUserProviders(), refreshGlobalCatalog()]);
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteProvider = async (prov: UserProvider) => {
    setBusyId(`del:${prov.id}`);
    try {
      await api.deleteUserProvider(prov.id);
      await Promise.all([loadUserProviders(), refreshGlobalCatalog()]);
      notify(`已移除「${prov.display_name}」`, "info");
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    try {
      const fresh = await api.syncModels();
      onCatalogSynced(fresh);
      await loadUserProviders();
      const total = fresh.llm_providers.reduce((a, p) => a + p.models.length, 0) + fresh.image_models.length;
      notify(`已同步全部最新模型，共 ${total} 款`, "success");
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setSyncingAll(false);
    }
  };

  const llmProviders = modelCatalog?.llm_providers || [];
  const imageModels = modelCatalog?.image_models || [];
  const q = query.trim().toLowerCase();

  const filteredLlmProviders = useMemo(
    () =>
      llmProviders.map((prov) => ({
        ...prov,
        models: q
          ? prov.models.filter(
              (m) => m.id.toLowerCase().includes(q) || (m.label || "").toLowerCase().includes(q),
            )
          : prov.models,
      })),
    [llmProviders, q],
  );

  const filteredImageModels = useMemo(
    () =>
      q
        ? imageModels.filter(
            (m) => m.id.toLowerCase().includes(q) || (m.label || "").toLowerCase().includes(q),
          )
        : imageModels,
    [imageModels, q],
  );

  const officialPresets = presets.filter((p) => p.category === "official");
  const relayPresets = presets.filter((p) => p.category !== "official");

  const renderVendorAvatar = (vendor: string, size: "sm" | "md" = "md") => {
    const meta = VENDOR_BADGE[vendor] || VENDOR_BADGE.custom;
    return (
      <span
        className={`${
          size === "sm" ? "w-6 h-6 text-[11px] rounded-lg" : "w-8 h-8 text-xs rounded-xl"
        } bg-gradient-to-br ${meta.gradient} text-white flex items-center justify-center font-bold shrink-0 shadow-xs`}
      >
        {meta.letter}
      </span>
    );
  };

  const activePreset = presets.find((p) => p.vendor === form.vendor);

  return (
    <div className="space-y-5 seed-step-in">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-[#0052FF]/10 to-sky-400/15 border border-sky-200/70 flex items-center justify-center text-[#0052FF] shrink-0">
            <KeyRound className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-slate-900 tracking-tight">厂商模型</h1>
            <p className="text-[11.5px] text-slate-400 truncate">管理个人官方厂商与第三方中转接入</p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="seed-segmented p-1">
            <button
              type="button"
              onClick={() => setSubTab("vendors")}
              className={`px-3.5 py-1 rounded-full text-xs font-medium transition ${
                subTab === "vendors" ? "bg-slate-900 text-white shadow-xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              我的接入 ({userProviders.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab("catalog")}
              className={`px-3.5 py-1 rounded-full text-xs font-medium transition ${
                subTab === "catalog" ? "bg-slate-900 text-white shadow-xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              全部模型
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              openPresetModal(
                presets.find((p) => p.vendor === "custom") || {
                  vendor: "custom",
                  name: "自定义中转站",
                  category: "relay",
                  description: "",
                  default_base_url: "https://",
                  protocol: "openai_compatible",
                  capability: "both",
                  key_placeholder: "sk-...",
                  docs_url: "",
                  default_model: "",
                  models: [],
                },
              )
            }
            className="seed-btn px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            自定义接入
          </button>
        </div>
      </div>

      {subTab === "vendors" ? (
        <div className="space-y-4">
          {/* Section 1: Configured User Providers */}
          <div className="seed-panel rounded-2xl p-4 bg-white/95 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#0052FF]" />
                <span className="text-xs font-semibold text-slate-900">已配置渠道</span>
                <span className="text-[10.5px] font-mono px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-100">
                  {userProviders.filter((p) => p.enabled).length} 启用
                </span>
              </div>
              {userProviders.length > 0 ? (
                <button
                  type="button"
                  onClick={() => void handleSyncAll()}
                  disabled={syncingAll}
                  className="px-2.5 py-1 rounded-full bg-slate-50 hover:bg-sky-50 border border-slate-200/75 hover:border-sky-200 text-[11px] font-medium text-slate-600 hover:text-sky-700 inline-flex items-center gap-1 transition"
                >
                  <RefreshCw className={`w-3 h-3 ${syncingAll ? "animate-spin" : ""}`} />
                  {syncingAll ? "同步中..." : "同步全部"}
                </button>
              ) : null}
            </div>

            {loadingProviders ? (
              <div className="py-8 flex items-center justify-center text-slate-400 text-xs gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
                加载中...
              </div>
            ) : userProviders.length === 0 ? (
              <div className="rounded-xl border border-dashed border-sky-200/90 bg-gradient-to-br from-sky-50/40 to-white px-4 py-6 text-center space-y-1">
                <div className="text-xs font-semibold text-slate-800">尚未配置个人模型渠道</div>
                <p className="text-[11.5px] text-slate-400">
                  点击下方任意官方厂商或第三方中转站即可快速接入自己的 API Key
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {userProviders.map((prov) => {
                  const isTesting = busyId === `test:${prov.id}`;
                  const isSyncing = busyId === `sync:${prov.id}`;
                  return (
                    <div
                      key={prov.id}
                      className={`rounded-2xl p-3.5 border transition-all space-y-3 ${
                        prov.is_default
                          ? "bg-gradient-to-br from-sky-50/55 via-white to-white border-sky-300 shadow-[0_8px_24px_-16px_rgba(0,82,255,0.28)]"
                          : prov.enabled
                            ? "bg-white border-slate-200/80 hover:border-sky-200 hover:shadow-[0_10px_28px_-18px_rgba(2,132,199,0.22)]"
                            : "bg-slate-50/70 border-slate-200/60 opacity-60"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {renderVendorAvatar(prov.vendor)}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-semibold text-slate-900 truncate">{prov.display_name}</span>
                              {prov.is_default ? (
                                <span className="text-[9.5px] px-1.5 py-0.5 rounded-full bg-[#0052FF] text-white font-medium inline-flex items-center gap-0.5">
                                  <Star className="w-2.5 h-2.5 fill-current" />
                                  默认
                                </span>
                              ) : null}
                              <span
                                className={`text-[9.5px] px-1.5 py-0.5 rounded-full border font-medium ${
                                  prov.connection_type === "official"
                                    ? "bg-emerald-50 text-emerald-700 border-emerald-200/80"
                                    : "bg-sky-50 text-sky-700 border-sky-200/80"
                                }`}
                              >
                                {prov.connection_label}
                              </span>
                            </div>
                            <div className="text-[10.5px] font-mono text-slate-400 truncate mt-0.5">
                              {prov.endpoint_host || prov.base_url} · {prov.api_key_masked}
                            </div>
                          </div>
                        </div>

                        <label className="inline-flex items-center cursor-pointer shrink-0">
                          <input
                            type="checkbox"
                            checked={prov.enabled}
                            onChange={() => void handleToggleEnabled(prov)}
                            className="sr-only peer"
                          />
                          <div className="w-8 h-4.5 bg-slate-200 peer-checked:bg-[#0052FF] rounded-full relative transition after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-3.5 after:h-3.5 after:bg-white after:rounded-full after:transition peer-checked:after:translate-x-3.5" />
                        </label>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                        <span className="inline-flex items-center gap-1.5 text-slate-500 min-w-0">
                          {prov.last_test_status === "ok" ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          ) : prov.last_test_status === "error" ? (
                            <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                          ) : (
                            <Wifi className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          )}
                          <span className="truncate">
                            {prov.last_test_message || `${prov.models.length} 款可用模型`}
                          </span>
                        </span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100/90 text-slate-500 font-medium shrink-0">
                          {prov.capability === "both" ? "对话与生图" : prov.capability === "image" ? "图像生成" : "对话与代码"}
                        </span>
                      </div>

                      {prov.models.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {prov.models.slice(0, 5).map((m) => (
                            <span
                              key={m.id}
                              className="text-[10px] font-mono px-2 py-0.5 rounded-lg bg-slate-50 border border-slate-200/70 text-slate-600 truncate max-w-[175px]"
                            >
                              {m.id}
                            </span>
                          ))}
                          {prov.models.length > 5 ? (
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded-lg bg-sky-50 text-sky-600">
                              +{prov.models.length - 5}
                            </span>
                          ) : null}
                        </div>
                      ) : null}

                      <div className="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-slate-100">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isTesting}
                            onClick={() => void handleTestProvider(prov)}
                            className="px-2.5 py-1 rounded-full bg-slate-50 hover:bg-sky-50 border border-slate-200/80 hover:border-sky-200 text-[11px] font-medium text-slate-700 hover:text-sky-700 inline-flex items-center gap-1 transition"
                          >
                            {isTesting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wifi className="w-3 h-3" />}
                            测试连通
                          </button>
                          <button
                            type="button"
                            disabled={isSyncing}
                            onClick={() => void handleSyncProvider(prov)}
                            className="px-2.5 py-1 rounded-full bg-slate-50 hover:bg-sky-50 border border-slate-200/80 hover:border-sky-200 text-[11px] font-medium text-slate-700 hover:text-sky-700 inline-flex items-center gap-1 transition"
                          >
                            <RefreshCw className={`w-3 h-3 ${isSyncing ? "animate-spin" : ""}`} />
                            同步模型
                          </button>
                          {!prov.is_default ? (
                            <button
                              type="button"
                              onClick={() => void handleSetDefault(prov)}
                              className="px-2.5 py-1 rounded-full bg-slate-50 hover:bg-amber-50 border border-slate-200/80 hover:border-amber-200 text-[11px] font-medium text-slate-700 hover:text-amber-700 inline-flex items-center gap-1 transition"
                            >
                              <Star className="w-3 h-3" />
                              设为默认
                            </button>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(prov)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-sky-50 transition"
                            title="编辑"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteProvider(prov)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                            title="删除"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Section 2: Official Vendor Quick-Add Grid */}
          <div className="seed-panel rounded-2xl p-4 bg-white/95 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-sky-500" />
                <span className="text-xs font-semibold text-slate-900">官方模型厂商</span>
              </div>
              <span className="text-[10.5px] text-slate-400">2026 最新模型预设</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {officialPresets.map((preset) => {
                const configuredCount = userProviders.filter((u) => u.vendor === preset.vendor).length;
                return (
                  <button
                    key={preset.vendor}
                    type="button"
                    onClick={() => openPresetModal(preset)}
                    className="text-left rounded-2xl p-3 border border-slate-200/75 hover:border-sky-300 bg-slate-50/40 hover:bg-white hover:shadow-[0_10px_28px_-16px_rgba(2,132,199,0.24)] hover:-translate-y-[1px] transition-all flex flex-col justify-between gap-2 group"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {renderVendorAvatar(preset.vendor, "sm")}
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate group-hover:text-[#0052FF] transition-colors">
                            {preset.name}
                          </div>
                          <div className="text-[10px] font-mono text-slate-400 truncate">
                            {preset.default_model || "自动同步最新模型"}
                          </div>
                        </div>
                      </div>
                      {configuredCount > 0 ? (
                        <span className="text-[9.5px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 shrink-0 font-medium">
                          已接入 {configuredCount}
                        </span>
                      ) : (
                        <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-sky-50/80 text-sky-600 font-medium shrink-0 group-hover:bg-[#0052FF] group-hover:text-white transition-colors">
                          接入
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 line-clamp-1 leading-snug">{preset.description}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section 3: Third-Party Relays */}
          <div className="seed-panel rounded-2xl p-4 bg-white/95 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-emerald-500" />
                <span className="text-xs font-semibold text-slate-900">第三方聚合与自定义中转</span>
              </div>
              <span className="text-[10.5px] text-slate-400">OpenRouter · 硅基流动 · 任意兼容站</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {relayPresets.map((preset) => (
                <button
                  key={preset.vendor}
                  type="button"
                  onClick={() => openPresetModal(preset)}
                  className="text-left rounded-2xl p-3 border border-slate-200/75 hover:border-emerald-300 bg-slate-50/40 hover:bg-white hover:shadow-[0_10px_28px_-16px_rgba(16,185,129,0.22)] hover:-translate-y-[1px] transition-all flex flex-col justify-between gap-2 group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {renderVendorAvatar(preset.vendor, "sm")}
                      <span className="text-xs font-semibold text-slate-900 truncate group-hover:text-emerald-700 transition-colors">
                        {preset.name}
                      </span>
                    </div>
                    <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-emerald-50/80 text-emerald-600 font-medium shrink-0 group-hover:bg-emerald-600 group-hover:text-white transition-colors">
                      接入
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 line-clamp-1 leading-snug">{preset.description}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        /* Sub-Tab 2: Unified Searchable All Available Models Catalog */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索厂商或模型名称..."
                className="seed-input w-full rounded-full pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={() => void handleSyncAll()}
              disabled={syncingAll}
              className="seed-btn px-4 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingAll ? "animate-spin" : ""}`} />
              {syncingAll ? "同步中..." : "同步最新模型"}
            </button>
          </div>

          <div className="space-y-3.5">
            {filteredLlmProviders.map((prov) => (
              <div key={prov.id} className="seed-panel rounded-2xl p-4 space-y-3 bg-white/95">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <div className="flex items-center gap-2 min-w-0">
                    {renderVendorAvatar(prov.vendor || prov.id, "sm")}
                    <span className="text-xs font-semibold text-slate-900 truncate">{prov.display_name}</span>
                    {prov.source === "user" ? (
                      <span className="text-[10px] px-2 py-0.5 rounded-full font-medium border bg-emerald-50 text-emerald-700 border-emerald-200/80 shrink-0">
                        我的 Key
                      </span>
                    ) : (
                      <span className="text-[10px] px-2 py-0.5 rounded-full font-medium border bg-slate-50 text-slate-500 border-slate-200/80 shrink-0">
                        系统预置
                      </span>
                    )}
                    <span className="text-[10px] font-mono text-slate-400 truncate">{prov.endpoint_host}</span>
                    <span className="text-[11px] font-mono text-slate-400 shrink-0">{prov.models.length} 款</span>
                  </div>
                  <span
                    className={`text-[10.5px] font-medium px-2.5 py-0.5 rounded-full border shrink-0 inline-flex items-center gap-1 ${
                      prov.configured
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200/80"
                        : "bg-slate-100 text-slate-500 border-slate-200"
                    }`}
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    {prov.configured ? "已连通" : "未配置"}
                  </span>
                </div>

                {prov.models.length === 0 ? (
                  <div className="text-xs text-slate-400 py-4 text-center">没有匹配的模型</div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {prov.models.map((m) => {
                      const isDefault = modelCatalog?.default_provider === prov.id && modelCatalog?.default_model === m.id;
                      const visibleTags = (m.tags || []).filter((t) => TAG_ZH[t]).slice(0, 3);
                      return (
                        <div
                          key={`${prov.id}:${m.id}`}
                          className={`rounded-xl p-3 border transition-all flex flex-col justify-between gap-2 min-w-0 ${
                            isDefault
                              ? "bg-sky-50/55 border-sky-300 shadow-xs"
                              : "bg-slate-50/55 border-slate-200/70 hover:bg-white hover:border-sky-200"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center justify-between gap-2 min-w-0">
                              <span title={m.label || m.id} className="text-xs font-semibold text-slate-900 truncate">
                                {m.label || m.id}
                              </span>
                              {isDefault ? (
                                <span className="text-[9.5px] px-1.5 py-0.5 rounded-full bg-[#0052FF] text-white font-medium shrink-0">
                                  默认
                                </span>
                              ) : null}
                            </div>
                            <div className="text-[10.5px] font-mono text-slate-400 truncate mt-0.5">{m.id}</div>
                          </div>

                          {visibleTags.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {visibleTags.map((t) => (
                                <span
                                  key={t}
                                  className={`text-[9.5px] px-1.5 py-0.5 rounded-md border font-medium ${TAG_ZH[t].cls}`}
                                >
                                  {TAG_ZH[t].label}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="seed-panel rounded-2xl p-4 space-y-3 bg-white/95">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-6 h-6 rounded-lg bg-gradient-to-br from-sky-500 to-cyan-400 text-white flex items-center justify-center shrink-0">
                  <ImageIcon className="w-3.5 h-3.5" />
                </span>
                <span className="text-xs font-semibold text-slate-900 truncate">图像生成模型</span>
                <span className="text-[11px] font-mono text-slate-400 shrink-0">{filteredImageModels.length} 款</span>
              </div>
              <span
                className={`text-[10.5px] font-medium px-2.5 py-0.5 rounded-full border shrink-0 ${
                  system?.image_provider_configured
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200/80"
                    : "bg-amber-50 text-amber-700 border-amber-200/80"
                }`}
              >
                {system?.image_provider_configured ? "已连通" : "未配置"}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {filteredImageModels.map((m) => {
                const isDefault = modelCatalog?.default_image_model === m.id;
                const visibleTags = (m.tags || []).filter((t) => TAG_ZH[t]).slice(0, 3);
                return (
                  <div
                    key={`${m.provider || "sys"}:${m.id}`}
                    className={`rounded-xl p-3 border transition-all flex flex-col justify-between gap-2 min-w-0 ${
                      isDefault
                        ? "bg-sky-50/55 border-sky-300 shadow-xs"
                        : "bg-slate-50/55 border-slate-200/70 hover:bg-white hover:border-sky-200"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <span title={m.label || m.id} className="text-xs font-semibold text-slate-900 truncate">
                          {m.label || m.id}
                        </span>
                        {m.source === "user" ? (
                          <span className="text-[9.5px] px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 shrink-0">
                            我的 Key
                          </span>
                        ) : isDefault ? (
                          <span className="text-[9.5px] px-1.5 py-0.5 rounded-full bg-sky-600 text-white font-medium shrink-0">
                            默认
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[10.5px] font-mono text-slate-400 truncate mt-0.5">{m.id}</div>
                    </div>
                    {visibleTags.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {visibleTags.map((t) => (
                          <span
                            key={t}
                            className={`text-[9.5px] px-1.5 py-0.5 rounded-md border font-medium ${TAG_ZH[t].cls}`}
                          >
                            {TAG_ZH[t].label}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Clean Minimal Add / Edit Vendor Modal */}
      {modalOpen ? (
        <div
          onClick={() => setModalOpen(false)}
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[500px] rounded-[24px] bg-white border border-slate-200/90 shadow-[0_28px_70px_-18px_rgba(15,23,42,0.28)] overflow-hidden seed-pop-in"
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                {renderVendorAvatar(form.vendor, "sm")}
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 truncate">
                    {form.id ? "编辑渠道" : `接入 ${form.display_name || "自定义渠道"}`}
                  </div>
                  <div className="text-[11px] text-slate-400">独立账号密钥，加密存储</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveProvider(e)} className="p-5 space-y-4">
              <div className="space-y-1.5">
                <label className="text-[11.5px] font-medium text-slate-700">渠道名称</label>
                <input
                  value={form.display_name}
                  onChange={(e) => setForm((f) => ({ ...f, display_name: e.target.value }))}
                  placeholder="例如：OpenAI / 我的中转站"
                  className="seed-input w-full rounded-xl px-3.5 py-2 text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11.5px] font-medium text-slate-700">接口地址</label>
                  {activePreset?.docs_url ? (
                    <a
                      href={activePreset.docs_url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-[#0052FF] hover:underline inline-flex items-center gap-0.5 font-medium"
                    >
                      获取 Key
                      <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  ) : null}
                </div>
                <input
                  value={form.base_url}
                  onChange={(e) => setForm((f) => ({ ...f, base_url: e.target.value }))}
                  placeholder="https://api.openai.com/v1"
                  className="seed-input w-full rounded-xl px-3.5 py-2 text-xs font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[11.5px] font-medium text-slate-700">API Key</label>
                <div className="relative">
                  <input
                    type={showKey ? "text" : "password"}
                    value={form.api_key}
                    onChange={(e) => setForm((f) => ({ ...f, api_key: e.target.value }))}
                    placeholder={form.id ? "留空保持原密钥不变" : activePreset?.key_placeholder || "sk-..."}
                    className="seed-input w-full rounded-xl pl-3.5 pr-9 py-2 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((p) => !p)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11.5px] font-medium text-slate-700">默认模型</label>
                <input
                  value={form.default_model}
                  onChange={(e) => setForm((f) => ({ ...f, default_model: e.target.value }))}
                  placeholder="留空则自动选用同步到的首款模型"
                  className="seed-input w-full rounded-xl px-3.5 py-2 text-xs font-mono"
                />
              </div>

              {/* Clean Full-Width Segmented Pills for Capability & Protocol (zero text truncation!) */}
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-[11.5px] font-medium text-slate-700">用途</label>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100/90 border border-slate-200/60">
                    {CAPABILITY_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, capability: opt.id }))}
                        className={`py-1.5 px-2 rounded-lg text-xs font-medium transition whitespace-nowrap ${
                          form.capability === opt.id
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-500 hover:text-slate-800"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11.5px] font-medium text-slate-700">接口协议</label>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100/90 border border-slate-200/60">
                    {PROTOCOL_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, protocol: opt.id }))}
                        className={`py-1.5 px-2 rounded-lg text-xs font-medium transition whitespace-nowrap ${
                          form.protocol === opt.id
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-500 hover:text-slate-800"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5 pt-0.5 text-xs text-slate-600">
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={form.is_default}
                    onChange={(e) => setForm((f) => ({ ...f, is_default: e.target.checked }))}
                    className="rounded border-slate-300 text-[#0052FF] focus:ring-sky-500"
                  />
                  <span>设为默认渠道</span>
                </label>
                {!form.id ? (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={form.auto_sync}
                      onChange={(e) => setForm((f) => ({ ...f, auto_sync: e.target.checked }))}
                      className="rounded border-slate-300 text-[#0052FF] focus:ring-sky-500"
                    />
                    <span>保存后自动同步模型</span>
                  </label>
                ) : null}
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="seed-btn-ghost px-4 py-2 rounded-full text-xs font-medium"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="seed-btn px-5 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  {saving ? "保存中..." : form.id ? "保存" : "保存并接入"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
};
