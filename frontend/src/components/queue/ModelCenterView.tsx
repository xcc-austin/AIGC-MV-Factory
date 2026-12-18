import React, { useMemo, useState } from "react";
import { CheckCircle2, Cpu, Image as ImageIcon, RefreshCw, Search, Sparkles } from "lucide-react";
import { useToast } from "@/components/common/ToastProvider";
import { api } from "@/lib/api";
import type { ModelCatalog, SystemStatus } from "@/lib/types";

interface Props {
  system: SystemStatus | null;
  modelCatalog: ModelCatalog | null;
  onCatalogSynced: (catalog: ModelCatalog) => void;
}

const TAG_ZH: Record<string, { label: string; cls: string }> = {
  flagship: { label: "旗舰", cls: "bg-sky-50 text-sky-700 border-sky-200" },
  code: { label: "代码", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  vision: { label: "视觉审片", cls: "bg-cyan-50 text-cyan-700 border-cyan-200" },
  fast: { label: "极速", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  new: { label: "上新", cls: "bg-blue-50 text-blue-700 border-blue-200" },
  review: { label: "审校", cls: "bg-violet-50 text-violet-700 border-violet-200" },
  cinematic: { label: "电影光影", cls: "bg-sky-50 text-sky-700 border-sky-200" },
  vibrant: { label: "高饱和", cls: "bg-amber-50 text-amber-700 border-amber-200" },
};

export const ModelCenterView: React.FC<Props> = ({ system, modelCatalog, onCatalogSynced }) => {
  const { notify } = useToast();
  const [syncing, setSyncing] = useState(false);
  const [query, setQuery] = useState("");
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

  const handleSync = async () => {
    setSyncing(true);
    try {
      const fresh = await api.syncModels();
      onCatalogSynced(fresh);
      const total = fresh.llm_providers.reduce((a, p) => a + p.models.length, 0) + fresh.image_models.length;
      notify(`已同步 ${total} 个在线模型`, "success");
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-4 seed-step-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-2xl bg-sky-50 border border-sky-100 flex items-center justify-center text-sky-600 shrink-0 shadow-xs">
            <Cpu className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-slate-900 leading-tight">模型中心</h1>
            <p className="text-[11.5px] text-slate-500 truncate">管理已接入的对话导演模型、代码生成模型与生图模型，随时一键同步最新接口列表</p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="relative w-48 sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索模型名称..."
              className="seed-input w-full rounded-full pl-8 pr-3 py-1.5 text-xs"
            />
          </div>
          <button
            type="button"
            onClick={() => void handleSync()}
            disabled={syncing}
            className="seed-btn px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "同步中..." : "同步接口模型"}
          </button>
        </div>
      </div>

      {/* LLM & Code Models Grid */}
      <div className="space-y-3.5">
        {filteredLlmProviders.map((prov) => (
          <div key={prov.id} className="seed-panel rounded-2xl p-4 space-y-3 bg-white">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-6 h-6 rounded-lg text-white flex items-center justify-center text-[11px] font-bold shrink-0 ${
                    prov.id === "deepseek"
                      ? "bg-gradient-to-br from-blue-600 to-indigo-500"
                      : "bg-gradient-to-br from-[#0052FF] to-sky-400"
                  }`}
                >
                  {prov.id === "deepseek" ? "D" : <Sparkles className="w-3.5 h-3.5" />}
                </span>
                <span className="text-xs font-semibold text-slate-900 truncate">{prov.display_name}</span>
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full font-medium border shrink-0 ${
                    prov.connection_type === "official"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-sky-50 text-sky-700 border-sky-200"
                  }`}
                >
                  {prov.connection_label || "中转站"}
                  {prov.endpoint_host ? ` · ${prov.endpoint_host}` : ""}
                </span>
                <span className="text-[11px] font-mono text-slate-400 shrink-0">{prov.models.length} 款</span>
              </div>
              <span
                className={`text-[10.5px] font-medium px-2.5 py-0.5 rounded-full border shrink-0 inline-flex items-center gap-1 ${
                  prov.configured
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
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
                  const isDefault = modelCatalog?.default_model === m.id;
                  const visibleTags = (m.tags || []).filter((t) => TAG_ZH[t]).slice(0, 3);
                  return (
                    <div
                      key={m.id}
                      className={`rounded-xl p-3 border transition-all flex flex-col justify-between gap-2 min-w-0 ${
                        isDefault
                          ? "bg-sky-50/55 border-sky-300 shadow-xs"
                          : "bg-slate-50/60 border-slate-200/70 hover:bg-white hover:border-sky-200"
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

      {/* Image Models Grid */}
      <div className="seed-panel rounded-2xl p-4 space-y-3 bg-white">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-6 h-6 rounded-lg bg-gradient-to-br from-sky-500 to-cyan-400 text-white flex items-center justify-center shrink-0">
              <ImageIcon className="w-3.5 h-3.5" />
            </span>
            <span className="text-xs font-semibold text-slate-900 truncate">文生图 / 图生图 / 多图融合模型</span>
            {imageModels[0] ? (
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full font-medium border shrink-0 ${
                  imageModels[0].connection_type === "official"
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-sky-50 text-sky-700 border-sky-200"
                }`}
              >
                {imageModels[0].connection_label || "中转站"}
                {imageModels[0].endpoint_host ? ` · ${imageModels[0].endpoint_host}` : ""}
              </span>
            ) : null}
            <span className="text-[11px] font-mono text-slate-400 shrink-0">{filteredImageModels.length} 款</span>
          </div>
          <span
            className={`text-[10.5px] font-medium px-2.5 py-0.5 rounded-full border shrink-0 ${
              system?.image_provider_configured
                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                : "bg-amber-50 text-amber-700 border-amber-200"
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
                key={m.id}
                className={`rounded-xl p-3 border transition-all flex flex-col justify-between gap-2 min-w-0 ${
                  isDefault
                    ? "bg-sky-50/55 border-sky-300 shadow-xs"
                    : "bg-slate-50/60 border-slate-200/70 hover:bg-white hover:border-sky-200"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span title={m.label || m.id} className="text-xs font-semibold text-slate-900 truncate">
                      {m.label || m.id}
                    </span>
                    {isDefault ? (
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
  );
};
