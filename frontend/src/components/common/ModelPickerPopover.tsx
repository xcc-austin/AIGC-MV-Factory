import React, { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Image as ImageIcon, Loader2, RefreshCw, Sparkles } from "lucide-react";
import type { ModelCatalog, ModelItem, ReasoningEffort } from "@/lib/types";

export const EFFORT_OPTIONS: Array<{
  id: ReasoningEffort;
  label: string;
  short: string;
  hint: string;
}> = [
  { id: "low", label: "Low", short: "Low", hint: "快速轻量" },
  { id: "medium", label: "Medium", short: "Medium", hint: "均衡速度" },
  { id: "high", label: "High", short: "High", hint: "深度推理" },
  { id: "xhigh", label: "Extra High", short: "Extra High", hint: "极致思考" },
];

export const effortLabel = (effort?: ReasoningEffort) =>
  EFFORT_OPTIONS.find((e) => e.id === effort)?.label || "High";

interface LLMProps {
  kind: "llm";
  catalog: ModelCatalog | null;
  provider: string;
  model: string;
  reasoningEffort?: ReasoningEffort;
  onChange: (provider: string, model: string, effort?: ReasoningEffort) => void;
  onSync?: () => Promise<void>;
  compact?: boolean;
  pill?: boolean;
  direction?: "up" | "down";
  align?: "left" | "right";
  className?: string;
}

interface ImageProps {
  kind: "image";
  catalog: ModelCatalog | null;
  model: string;
  onChange: (model: string) => void;
  onSync?: () => Promise<void>;
  compact?: boolean;
  pill?: boolean;
  direction?: "up" | "down";
  align?: "left" | "right";
  className?: string;
}

type Props = LLMProps | ImageProps;

const ProviderGlyph: React.FC<{ providerId: string; vendor?: string }> = ({ providerId, vendor }) => {
  const key = (vendor || providerId || "").toLowerCase();
  if (key.includes("deepseek")) {
    return (
      <span className="w-5 h-5 rounded-md bg-gradient-to-br from-blue-600 to-indigo-500 text-white flex items-center justify-center shrink-0 text-[10px] font-bold shadow-xs">
        D
      </span>
    );
  }
  if (key.includes("anthropic") || key.includes("claude")) {
    return (
      <span className="w-5 h-5 rounded-md bg-gradient-to-br from-amber-600 to-orange-500 text-white flex items-center justify-center shrink-0 text-[10px] font-bold shadow-xs">
        C
      </span>
    );
  }
  if (key.includes("google") || key.includes("gemini")) {
    return (
      <span className="w-5 h-5 rounded-md bg-gradient-to-br from-sky-500 to-blue-600 text-white flex items-center justify-center shrink-0 text-[10px] font-bold shadow-xs">
        G
      </span>
    );
  }
  if (key.includes("qwen")) {
    return (
      <span className="w-5 h-5 rounded-md bg-gradient-to-br from-violet-600 to-indigo-500 text-white flex items-center justify-center shrink-0 text-[10px] font-bold shadow-xs">
        Q
      </span>
    );
  }
  if (key.includes("kimi")) {
    return (
      <span className="w-5 h-5 rounded-md bg-gradient-to-br from-slate-800 to-slate-600 text-white flex items-center justify-center shrink-0 text-[10px] font-bold shadow-xs">
        K
      </span>
    );
  }
  if (key.includes("zhipu") || key.includes("glm")) {
    return (
      <span className="w-5 h-5 rounded-md bg-gradient-to-br from-cyan-600 to-blue-500 text-white flex items-center justify-center shrink-0 text-[10px] font-bold shadow-xs">
        Z
      </span>
    );
  }
  if (key.includes("xai") || key.includes("grok")) {
    return (
      <span className="w-5 h-5 rounded-md bg-gradient-to-br from-zinc-900 to-zinc-700 text-white flex items-center justify-center shrink-0 text-[10px] font-bold shadow-xs">
        X
      </span>
    );
  }
  if (key.includes("openrouter") || key.includes("siliconflow") || key.includes("custom")) {
    return (
      <span className="w-5 h-5 rounded-md bg-gradient-to-br from-emerald-500 to-teal-500 text-white flex items-center justify-center shrink-0 text-[10px] font-bold shadow-xs">
        R
      </span>
    );
  }
  if (key.includes("image")) {
    return (
      <span className="w-5 h-5 rounded-md bg-gradient-to-br from-sky-500 to-cyan-400 text-white flex items-center justify-center shrink-0 shadow-xs">
        <ImageIcon className="w-3 h-3" />
      </span>
    );
  }
  return (
    <span className="w-5 h-5 rounded-md bg-gradient-to-br from-[#0052FF] via-sky-500 to-cyan-400 text-white flex items-center justify-center shrink-0 shadow-xs">
      <Sparkles className="w-3 h-3" />
    </span>
  );
};

const tagMeta = (tags: string[] = []): { tier: string; isNew: boolean } => {
  const isNew = tags.includes("new");
  if (tags.includes("flagship")) return { tier: "旗舰", isNew };
  if (tags.includes("cinematic")) return { tier: "电影光影", isNew };
  if (tags.includes("vibrant")) return { tier: "高饱和", isNew };
  if (tags.includes("review")) return { tier: "审校", isNew };
  if (tags.includes("fast")) return { tier: "极速", isNew };
  if (tags.includes("code")) return { tier: "代码", isNew };
  return { tier: "", isNew };
};

export const ModelPickerPopover: React.FC<Props> = (props) => {
  const { catalog, onSync, compact = false, pill = false, direction = "down", align = "left", className = "" } = props;
  const [open, setOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [hoveredTarget, setHoveredTarget] = useState<{ provider: string; model: string } | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      setHoveredTarget(null);
      return;
    }
    if (props.kind === "llm") {
      setHoveredTarget({ provider: props.provider, model: props.model });
    }
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, props.kind, props.kind === "llm" ? props.provider : "", props.model]);

  const handleSync = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!onSync || syncing) return;
    setSyncing(true);
    try {
      await onSync();
    } finally {
      setSyncing(false);
    }
  };

  let activeLabel = props.model || "选择模型";
  let activeProvider = props.kind === "llm" ? props.provider : "gpt_image";
  const currentEffort: ReasoningEffort = props.kind === "llm" ? props.reasoningEffort || "high" : "high";

  if (props.kind === "llm" && catalog) {
    const prov = catalog.llm_providers.find((p) => p.id === props.provider);
    const found = prov?.models.find((m) => m.id === props.model);
    if (found) activeLabel = found.label || found.id;
  } else if (props.kind === "image" && catalog) {
    const found = catalog.image_models.find((m) => m.id === props.model);
    if (found) activeLabel = found.label || found.id;
  }

  const renderLLMRow = (item: ModelItem, provId: string, vendor?: string) => {
    if (props.kind !== "llm") return null;
    const selected = props.provider === provId && props.model === item.id;
    const isHovered = hoveredTarget?.provider === provId && hoveredTarget?.model === item.id;
    const { isNew } = tagMeta(item.tags);

    return (
      <button
        key={`${provId}:${item.id}`}
        type="button"
        onMouseEnter={() => setHoveredTarget({ provider: provId, model: item.id })}
        onClick={() => {
          props.onChange(provId, item.id, currentEffort);
          setOpen(false);
        }}
        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left transition-all ${
          isHovered || selected
            ? "bg-slate-100/95 text-slate-950"
            : "text-slate-700 hover:bg-slate-50"
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <ProviderGlyph providerId={provId} vendor={vendor} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[12.5px] font-medium text-slate-900 truncate">
                {item.label || item.id}
              </span>
              {selected ? (
                <span className="text-[11px] text-slate-500 font-normal shrink-0">
                  {effortLabel(currentEffort)}
                </span>
              ) : null}
              {isNew ? (
                <span className="text-[9.5px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200/80 font-medium leading-none shrink-0">
                  New
                </span>
              ) : null}
            </div>
          </div>
        </div>
        <ChevronRight className={`w-3.5 h-3.5 shrink-0 ${isHovered ? "text-sky-600" : "text-slate-300"}`} />
      </button>
    );
  };

  const renderImageRow = (item: ModelItem) => {
    if (props.kind !== "image") return null;
    const selected = props.model === item.id;
    const { tier, isNew } = tagMeta(item.tags);
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          props.onChange(item.id);
          setOpen(false);
        }}
        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left transition-all ${
          selected
            ? "bg-slate-100/95 text-slate-950 shadow-[inset_0_0_0_1px_rgba(14,165,233,0.22)]"
            : "text-slate-700 hover:bg-slate-50"
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <ProviderGlyph providerId="gpt_image" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[12.5px] font-medium text-slate-900 truncate">{item.label || item.id}</span>
              {tier ? <span className="text-[10.5px] text-slate-400 shrink-0">{tier}</span> : null}
              {isNew ? (
                <span className="text-[9.5px] px-1.5 py-0.5 rounded-full bg-sky-50 text-sky-600 border border-sky-200/80 font-medium leading-none shrink-0">
                  New
                </span>
              ) : null}
            </div>
            {item.label !== item.id ? (
              <div className="text-[10px] font-mono text-slate-400 truncate">{item.id}</div>
            ) : null}
          </div>
        </div>
        {selected ? <Check className="w-3.5 h-3.5 text-sky-600 shrink-0" /> : null}
      </button>
    );
  };

  // Position Thinking Effort submenu on the open side so it never overflows off-screen
  const subMenuSide = align === "right" ? "right-full mr-2" : "left-full ml-2";

  return (
    <div ref={rootRef} className={`relative min-w-0 ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className={`w-full min-w-0 flex items-center justify-between gap-2 transition-all ${
          pill
            ? open
              ? "rounded-full bg-white border border-sky-400 shadow-[0_0_0_3px_rgba(56,189,248,0.14)] px-2.5 py-1"
              : "rounded-full bg-white/85 hover:bg-white border border-slate-200/85 hover:border-sky-300 px-2.5 py-1"
            : open
              ? "rounded-xl bg-white border border-sky-400 shadow-[0_0_0_3px_rgba(56,189,248,0.14)] px-2.5 py-1.5"
              : "rounded-xl bg-white/95 hover:bg-sky-50/30 border border-slate-200/90 hover:border-sky-300 shadow-[0_1px_2px_rgba(15,23,42,0.03)] px-2.5 py-1.5"
        }`}
      >
        <span className="flex items-center gap-1.5 min-w-0 flex-1">
          <ProviderGlyph providerId={activeProvider} />
          <span className={`truncate font-medium text-slate-800 ${compact || pill ? "text-[11.5px]" : "text-xs"}`}>
            {activeLabel}
          </span>
          {props.kind === "llm" ? (
            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-500 font-medium shrink-0 leading-none">
              {effortLabel(currentEffort)}
            </span>
          ) : null}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
            open ? "rotate-180 text-sky-500" : ""
          }`}
        />
      </button>

      {open ? (
        <div
          className={`absolute z-50 ${
            direction === "up" ? "bottom-full mb-2" : "top-full mt-2"
          } ${align === "right" ? "right-0" : "left-0"}`}
        >
          <div className="relative">
            {/* Primary Model List Panel */}
            <div className="w-[300px] max-w-[calc(100vw-32px)] rounded-2xl bg-white border border-slate-200/90 shadow-[0_24px_60px_-14px_rgba(15,23,42,0.2)] p-2 seed-pop-in">
              <div className="flex items-center justify-between px-2.5 py-1.5 mb-1 border-b border-slate-100">
                <span className="text-[11.5px] font-medium text-slate-500">
                  {props.kind === "llm" ? "Model · 选择模型与思考等级" : "生图模型"}
                </span>
                {onSync ? (
                  <button
                    type="button"
                    onClick={(e) => void handleSync(e)}
                    title="同步在线中转站模型"
                    className="p-1 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-sky-50 transition"
                  >
                    {syncing ? <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  </button>
                ) : null}
              </div>

              <div className="max-h-[340px] overflow-y-auto space-y-2.5 pr-0.5">
                {props.kind === "llm"
                  ? (catalog?.llm_providers || []).map((prov, provIdx) => {
                      const isOfficial = prov.connection_type === "official";
                      const connLabel = prov.connection_label || (isOfficial ? "官方直连" : "中转站");
                      return (
                        <div
                          key={prov.id}
                          className={`space-y-0.5 ${provIdx > 0 ? "pt-2 border-t border-slate-100" : ""}`}
                        >
                          <div className="flex items-center justify-between gap-2 px-2 pt-0.5 pb-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-[11px] font-semibold text-slate-700 shrink-0">
                                {prov.display_name}
                              </span>
                              <span
                                className={`text-[9.5px] px-1.5 py-0.5 rounded-md font-medium border leading-none shrink-0 ${
                                  isOfficial
                                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                    : "bg-sky-50 text-sky-700 border-sky-200"
                                }`}
                              >
                                {connLabel}
                              </span>
                              {prov.endpoint_host ? (
                                <span className="text-[9.5px] font-mono text-slate-400 truncate">
                                  {prov.endpoint_host}
                                </span>
                              ) : null}
                            </div>
                            <span className="text-[10px] font-mono text-slate-400 shrink-0">
                              {prov.models.length}
                            </span>
                          </div>
                          {prov.models.map((m) => renderLLMRow(m, prov.id, prov.vendor))}
                        </div>
                      );
                    })
                  : (() => {
                      const imgList = catalog?.image_models || [];
                      const first = imgList[0];
                      const isOfficial = first?.connection_type === "official";
                      const connLabel = first?.connection_label || (isOfficial ? "官方直连" : "中转站");
                      return (
                        <div className="space-y-0.5">
                          <div className="flex items-center justify-between gap-2 px-2 pt-0.5 pb-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-[11px] font-semibold text-slate-700 shrink-0">GPT Image</span>
                              <span
                                className={`text-[9.5px] px-1.5 py-0.5 rounded-md font-medium border leading-none shrink-0 ${
                                  isOfficial
                                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                    : "bg-sky-50 text-sky-700 border-sky-200"
                                }`}
                              >
                                {connLabel}
                              </span>
                              {first?.endpoint_host ? (
                                <span className="text-[9.5px] font-mono text-slate-400 truncate">
                                  {first.endpoint_host}
                                </span>
                              ) : null}
                            </div>
                            <span className="text-[10px] font-mono text-slate-400 shrink-0">{imgList.length}</span>
                          </div>
                          {imgList.map((m) => renderImageRow(m))}
                        </div>
                      );
                    })()}
              </div>
            </div>

            {/* Antigravity-Style Cascading Right/Left Sub-Menu: Thinking Effort */}
            {props.kind === "llm" && hoveredTarget ? (
              <div
                className={`hidden sm:block absolute top-3 ${subMenuSide} w-[188px] rounded-2xl bg-white border border-slate-200/90 shadow-[0_22px_54px_-14px_rgba(15,23,42,0.2)] p-2 seed-pop-in`}
              >
                <div className="px-2.5 py-1.5 mb-1 border-b border-slate-100 flex items-center justify-between">
                  <span className="text-[11.5px] font-medium text-slate-500">Thinking effort</span>
                  <span className="text-[10px] text-slate-400">思考等级</span>
                </div>
                <div className="space-y-0.5">
                  {EFFORT_OPTIONS.map((opt) => {
                    const isSameModel =
                      props.provider === hoveredTarget.provider && props.model === hoveredTarget.model;
                    const active = isSameModel && currentEffort === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          props.onChange(hoveredTarget.provider, hoveredTarget.model, opt.id);
                          setOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left transition ${
                          active
                            ? "bg-sky-50/90 text-slate-950 font-semibold"
                            : "text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <div>
                          <div className="text-[12.5px] leading-tight">{opt.label}</div>
                          <div className="text-[10px] text-slate-400 mt-0.5">{opt.hint}</div>
                        </div>
                        {active ? <Check className="w-3.5 h-3.5 text-sky-600 shrink-0" /> : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
};
