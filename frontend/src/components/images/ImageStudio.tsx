import React, { useMemo, useState } from "react";
import {
  Copy,
  Download,
  Eye,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import { ImageLightboxModal } from "@/components/common/MediaLightbox";
import { ModelPickerPopover } from "@/components/common/ModelPickerPopover";
import { SeedSelect } from "@/components/common/SeedSelect";
import { useToast } from "@/components/common/ToastProvider";
import { api, mediaUrl } from "@/lib/api";
import type { GeneratedImage, ModelCatalog } from "@/lib/types";

interface Props {
  images: GeneratedImage[];
  modelCatalog: ModelCatalog | null;
  configured: boolean;
  onImagesChanged: (next: GeneratedImage[]) => void;
  onCatalogSynced: (catalog: ModelCatalog) => void;
  onSendImageToCanvas?: (img: GeneratedImage) => void;
}

type GenMode = "text2img" | "img2img" | "multi_img2img";
type GalleryFilter = "all" | "generate" | "edit";

interface RefImageItem {
  id: string;
  url: string;
  label: string;
}

const formatShortTime = (iso?: string) => {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")} ${String(
      d.getHours(),
    ).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  } catch {
    return "";
  }
};

export const ImageStudio: React.FC<Props> = ({
  images,
  modelCatalog,
  configured,
  onImagesChanged,
  onCatalogSynced,
  onSendImageToCanvas,
}) => {
  const { notify } = useToast();
  const imageModels = modelCatalog?.image_models || [];
  const [mode, setMode] = useState<GenMode>("text2img");
  const [refs, setRefs] = useState<RefImageItem[]>([]);
  const [uploadingRef, setUploadingRef] = useState(false);

  const [prompt, setPrompt] = useState("");
  const [model, setModel] = useState(modelCatalog?.default_image_model || imageModels[0]?.id || "gpt-image-2.6");
  const [size, setSize] = useState("1536x1024");
  const [quality, setQuality] = useState<"low" | "medium" | "high" | "auto">("medium");
  const [generating, setGenerating] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Gallery filter, search & HD lightbox
  const [galleryFilter, setGalleryFilter] = useState<GalleryFilter>("all");
  const [galleryQuery, setGalleryQuery] = useState("");
  const [lightboxImage, setLightboxImage] = useState<GeneratedImage | null>(null);

  const maxRefs = mode === "img2img" ? 1 : mode === "multi_img2img" ? 6 : 0;

  const filteredImages = useMemo(() => {
    const q = galleryQuery.trim().toLowerCase();
    return images.filter((img) => {
      if (galleryFilter === "generate" && img.operation === "edit") return false;
      if (galleryFilter === "edit" && img.operation !== "edit") return false;
      if (!q) return true;
      return img.prompt.toLowerCase().includes(q) || img.model.toLowerCase().includes(q);
    });
  }, [images, galleryFilter, galleryQuery]);

  const handleModeSwitch = (nextMode: GenMode) => {
    setMode(nextMode);
    if (nextMode === "text2img") {
      setRefs([]);
    } else if (nextMode === "img2img" && refs.length > 1) {
      setRefs(refs.slice(0, 1));
    }
  };

  const handleUploadRefs = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const remaining = Math.max(0, maxRefs - refs.length);
    if (remaining === 0) {
      notify(mode === "img2img" ? "单图生图仅支持 1 张参考图，可切换到「多图融合」" : "最多支持同时选择 6 张参考图", "info");
      return;
    }
    setUploadingRef(true);
    try {
      const added: RefImageItem[] = [];
      for (const file of Array.from(files).slice(0, remaining)) {
        const up = await api.uploadFile(file);
        if (up.kind !== "image") {
          notify(`${file.name} 不是图片格式`, "error");
          continue;
        }
        added.push({ id: up.id, url: mediaUrl(up.content_url), label: up.filename });
      }
      if (added.length > 0) {
        setRefs((prev) => [...prev, ...added].slice(0, maxRefs));
        notify(`已添加 ${added.length} 张参考图`, "success");
      }
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setUploadingRef(false);
    }
  };

  const pickFromGallery = (img: GeneratedImage) => {
    if (mode === "text2img") {
      setMode("img2img");
      setRefs([{ id: img.id, url: mediaUrl(img.content_url), label: img.prompt.slice(0, 14) }]);
      notify("已切换为「图生图」并挂载该参考图", "success");
      return;
    }
    if (refs.some((r) => r.id === img.id)) {
      notify("该图片已在参考图列表中", "info");
      return;
    }
    if (mode === "img2img") {
      setMode("multi_img2img");
      setRefs((prev) => [...prev, { id: img.id, url: mediaUrl(img.content_url), label: img.prompt.slice(0, 14) }]);
      notify("已自动升级为「多图融合」并加入参考图", "success");
      return;
    }
    if (refs.length >= 6) {
      notify("多图融合最多支持 6 张参考图", "error");
      return;
    }
    setRefs((prev) => [...prev, { id: img.id, url: mediaUrl(img.content_url), label: img.prompt.slice(0, 14) }]);
    notify(`已加入参考图（当前 ${refs.length + 1} 张）`, "success");
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      const fresh = await api.syncModels();
      onCatalogSynced(fresh);
      notify(`已同步 ${fresh.image_models.length} 个生图模型`, "success");
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setSyncing(false);
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = prompt.trim();
    if (cleaned.length < 2) {
      notify("请输入画面描述或编辑指令", "error");
      return;
    }
    if (mode === "img2img" && refs.length < 1) {
      notify("图生图模式请先上传或从下方画廊选择 1 张参考图", "error");
      return;
    }
    if (mode === "multi_img2img" && refs.length < 2) {
      notify("多图融合模式请至少添加 2 张参考图", "error");
      return;
    }

    setGenerating(true);
    try {
      const created =
        mode === "text2img"
          ? await api.generateImage({
              prompt: cleaned,
              model,
              size,
              quality,
              output_format: "png",
            })
          : await api.editImage({
              prompt: cleaned,
              model,
              size,
              quality,
              output_format: "png",
              source_image_ids: refs.map((r) => r.id),
            });
      onImagesChanged([created, ...images]);
      setPrompt("");
      notify(
        mode === "text2img"
          ? `文生图完成 (${model})`
          : mode === "img2img"
            ? `图生图完成 (${model})`
            : `多图融合生图完成 (${refs.length} 图融合)`,
        "success",
      );
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-5 seed-step-in">
      <ImageLightboxModal
        image={lightboxImage}
        onClose={() => setLightboxImage(null)}
        onUseAsReference={pickFromGallery}
        onSendToCanvas={onSendImageToCanvas}
      />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-2xl bg-sky-50 border border-sky-100 flex items-center justify-center text-sky-600 shrink-0 shadow-xs">
            <ImageIcon className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-slate-900 leading-tight">视觉生图台</h1>
            <p className="text-[11.5px] text-slate-500 truncate">支持文生图、单图重绘（图生图）与 2~6 张多图融合生图，点击任意作品可查看大图与完整提示词</p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleSync()}
            disabled={syncing}
            className="seed-btn-ghost px-3.5 py-1.5 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-sky-600 ${syncing ? "animate-spin" : ""}`} />
            同步生图模型
          </button>
          <span
            className={`px-2.5 py-1 rounded-full text-[10.5px] font-medium border ${
              configured ? "bg-emerald-50 border-emerald-200 text-emerald-700" : "bg-amber-50 border-amber-200 text-amber-700"
            }`}
          >
            {configured ? "服务已连通" : "未配置生图密钥"}
          </span>
        </div>
      </div>

      {/* Floating Composer */}
      <form onSubmit={handleGenerate} noValidate className="dreamina-composer rounded-[22px] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="seed-segmented">
            {[
              { id: "text2img" as const, label: "文生图", icon: Wand2 },
              { id: "img2img" as const, label: "图生图", icon: ImagePlus },
              { id: "multi_img2img" as const, label: "多图融合生图", icon: Layers },
            ].map((item) => {
              const Icon = item.icon;
              const active = mode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleModeSwitch(item.id)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition ${
                    active ? "bg-slate-900 text-white shadow-sm" : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>
          {mode !== "text2img" ? (
            <span className="text-[11px] text-slate-500">
              {mode === "img2img" ? "上传或从下方画廊点选 1 张参考图" : `已选 ${refs.length}/6 张参考图（支持角色+场景+风格融合）`}
            </span>
          ) : null}
        </div>

        {/* Reference Strip */}
        {mode !== "text2img" ? (
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {refs.map((ref, idx) => (
              <div
                key={ref.id}
                className="relative group w-20 h-20 rounded-xl overflow-hidden border border-sky-200 bg-white shadow-xs seed-pop-in"
              >
                <img src={ref.url} alt={ref.label} className="w-full h-full object-cover" />
                <span className="absolute bottom-1 left-1 px-1.5 py-0.2 rounded bg-slate-900/75 text-white text-[9px] font-mono">
                  图{idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => setRefs((prev) => prev.filter((item) => item.id !== ref.id))}
                  className="absolute top-1 right-1 w-4 h-4 rounded-full bg-slate-900/75 text-white flex items-center justify-center hover:bg-rose-500 transition"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
            ))}

            {refs.length < maxRefs ? (
              <label className="w-20 h-20 rounded-xl border border-dashed border-sky-300 bg-sky-50/50 hover:bg-sky-50 hover:border-sky-500 flex flex-col items-center justify-center gap-1 cursor-pointer text-sky-600 transition">
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple={mode === "multi_img2img"}
                  className="hidden"
                  onChange={(e) => {
                    void handleUploadRefs(e.target.files);
                    e.currentTarget.value = "";
                  }}
                />
                {uploadingRef ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    <span className="text-[10px] font-medium">{mode === "img2img" ? "上传参考图" : "添加多图"}</span>
                  </>
                )}
              </label>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
          <textarea
            rows={2}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={
              mode === "text2img"
                ? "描述你想生成的 MV 场景底图、材质纹理或专辑封面..."
                : mode === "img2img"
                  ? "描述如何重绘这张参考图（例如：转为晴空蓝白琉璃光影风格，保持主体构图）..."
                  : "描述多图融合指令（例如：将图1主角融入图2月下海面场景，采用图3蓝白琉璃色调）..."
            }
            className="seed-input flex-1 rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed resize-none"
          />
          <button
            type="submit"
            disabled={generating || prompt.trim().length < 2}
            className="seed-btn px-5 py-2.5 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 h-10"
          >
            {generating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {generating ? "绘制中..." : mode === "text2img" ? "文生图" : mode === "img2img" ? "图生图" : "多图融合生图"}
          </button>
        </div>

        {/* Custom Styled Params Row */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <div className="w-[215px]">
            <ModelPickerPopover
              kind="image"
              catalog={modelCatalog}
              model={model}
              onChange={setModel}
              onSync={handleSync}
              compact
            />
          </div>
          <div className="w-[140px]">
            <SeedSelect
              compact
              value={size}
              options={[
                { value: "1536x1024", label: "16:9 横屏", sublabel: "1536 × 1024" },
                { value: "1024x1536", label: "9:16 竖屏", sublabel: "1024 × 1536" },
                { value: "1024x1024", label: "1:1 封面", sublabel: "1024 × 1024" },
              ]}
              onChange={setSize}
            />
          </div>
          <div className="w-[132px]">
            <SeedSelect
              compact
              value={quality}
              options={[
                { value: "high", label: "超清画质", badge: "推荐" },
                { value: "medium", label: "标准画质" },
                { value: "low", label: "快速预览" },
              ]}
              onChange={(v) => setQuality(v as typeof quality)}
            />
          </div>
        </div>
      </form>

      {/* Upgraded Gallery Toolbar (Filter + Search) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-800">历史视觉画廊</span>
          <div className="seed-segmented text-[11px]">
            {(
              [
                ["all", `全部 (${images.length})`],
                ["generate", "文生图"],
                ["edit", "图生图 / 融合"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setGalleryFilter(id)}
                className={`px-2.5 py-1 rounded-full font-medium transition ${
                  galleryFilter === id ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={galleryQuery}
            onChange={(e) => setGalleryQuery(e.target.value)}
            placeholder="搜索历史提示词或模型..."
            className="seed-input w-full rounded-full pl-8 pr-3.5 py-1.5 text-xs"
          />
        </div>
      </div>

      {/* Equal-Height Crisp Visual Gallery Grid (Zero Text Overflow, Full Lightbox on Click) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredImages.length === 0 ? (
          <div className="col-span-full seed-panel rounded-2xl p-12 text-center space-y-1.5 bg-white">
            <Sparkles className="w-6 h-6 text-sky-500 mx-auto opacity-75" />
            <div className="text-xs font-medium text-slate-700">
              {galleryQuery ? "没有找到匹配的视觉作品" : "视觉画廊为空"}
            </div>
            <p className="text-[11px] text-slate-400">
              支持文生图、图生图与多图融合，生成后的图片也可一键选作参考图或发送到创意画布
            </p>
          </div>
        ) : (
          filteredImages.map((img) => (
            <div
              key={img.id}
              className="group seed-card rounded-2xl overflow-hidden flex flex-col bg-white"
            >
              {/* Fixed-Aspect Media Frame */}
              <div
                onClick={() => setLightboxImage(img)}
                className="relative aspect-[16/10] bg-slate-100 overflow-hidden cursor-pointer"
              >
                <img
                  src={mediaUrl(img.content_url)}
                  alt={img.prompt}
                  className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/65 via-slate-950/10 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-200" />

                <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-white/95 backdrop-blur-sm text-slate-700 shadow-xs">
                  {img.operation === "edit" ? "图生图 / 融合" : "文生图"}
                </span>

                {/* Clean Bottom Hover Action Bar */}
                <div className="absolute bottom-2.5 inset-x-2.5 flex items-center justify-between gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setLightboxImage(img);
                      }}
                      className="px-2.5 py-1 rounded-full bg-white/95 hover:bg-white text-slate-800 text-[10.5px] font-medium inline-flex items-center gap-1 shadow-sm transition"
                    >
                      <Eye className="w-3 h-3 text-sky-600" />
                      大图详情
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        pickFromGallery(img);
                      }}
                      className="px-2.5 py-1 rounded-full bg-slate-900/90 hover:bg-[#0052FF] text-white text-[10.5px] font-medium shadow-sm transition"
                    >
                      + 参考图
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    {onSendImageToCanvas ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSendImageToCanvas(img);
                        }}
                        className="p-1.5 rounded-full bg-white/95 text-slate-700 hover:text-sky-600 shadow-sm transition"
                        title="发送到创意画布"
                      >
                        <Layers className="w-3.5 h-3.5" />
                      </button>
                    ) : null}
                    <a
                      href={mediaUrl(img.content_url)}
                      download={`sonara-${img.id}.${img.output_format || "png"}`}
                      onClick={(e) => e.stopPropagation()}
                      className="p-1.5 rounded-full bg-white/95 text-slate-700 hover:text-sky-600 shadow-sm transition"
                      title="下载原图"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>
              </div>

              {/* Clean Fixed-Height Caption Footer — Long Prompts Never Break Card or Spill */}
              <div className="p-3.5 space-y-2 min-w-0">
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <p
                    onClick={() => setLightboxImage(img)}
                    title={img.prompt}
                    className="text-xs font-medium text-slate-800 truncate flex-1 min-w-0 cursor-pointer hover:text-sky-600 transition"
                  >
                    {img.prompt}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(img.prompt);
                      notify("已复制完整提示词", "success");
                    }}
                    className="p-1 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-sky-50 shrink-0 transition"
                    title="复制完整提示词"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 text-[10.5px] text-slate-400">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 font-mono text-[10px] truncate max-w-[130px]">
                      {img.model}
                    </span>
                    <span className="font-mono text-[10px] shrink-0">{img.size}</span>
                  </div>
                  <span className="font-mono text-[10px] shrink-0">{formatShortTime(img.created_at)}</span>
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
