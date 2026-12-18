import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Download,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Move,
  Music2,
  Plus,
  Sparkles,
  Trash2,
  Type,
  Upload,
  Wand2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { ModelPickerPopover } from "@/components/common/ModelPickerPopover";
import { SeedSelect } from "@/components/common/SeedSelect";
import { useToast } from "@/components/common/ToastProvider";
import { api, mediaUrl } from "@/lib/api";
import type { GeneratedImage, ModelCatalog, MVJob, UploadReference } from "@/lib/types";
import { validateAudioFile } from "@/lib/validation";

const validateCanvasImage = (file: File): string | null => {
  if (!file.type.startsWith("image/")) return "仅支持 PNG / JPG / WEBP 图片文件";
  if (file.size > 20 * 1024 * 1024) return "单张图片不能超过 20MB";
  return null;
};

interface Props {
  modelCatalog: ModelCatalog | null;
  incomingImage?: GeneratedImage | null;
  onConsumedIncomingImage?: () => void;
  onImagesChanged?: () => Promise<void>;
  onCatalogSynced: (catalog: ModelCatalog) => void;
  onJobCreated: (job: MVJob) => void;
}

interface CanvasNode {
  id: string;
  kind: "image" | "text";
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  imageUrl?: string;
  uploadId?: string;
  prompt?: string;
  textContent?: string;
  accentColor?: string;
  parentIds?: string[];
}

const ASPECT_OPTIONS = [
  { value: "1536x1024", label: "16:9 横屏电影", sublabel: "1536 × 1024" },
  { value: "1024x1536", label: "9:16 竖屏镜头", sublabel: "1024 × 1536" },
  { value: "1024x1024", label: "1:1 方形封面", sublabel: "1024 × 1024" },
];

const STARTER_NODES: CanvasNode[] = [
  {
    id: "starter-1",
    kind: "image",
    title: "开场 · 月下琉璃舞台",
    x: 80,
    y: 72,
    w: 280,
    h: 184,
    imageUrl: "/assets/card-stage.jpg",
    prompt: "月下琉璃水面穹顶舞台，蓝白折射光束",
  },
  {
    id: "starter-2",
    kind: "image",
    title: "中景 · 蓝白液态光幕",
    x: 410,
    y: 72,
    w: 280,
    h: 184,
    imageUrl: "/assets/card-cinema.png",
    prompt: "电影级晶莹蓝白光柱与人物剪影",
  },
  {
    id: "starter-3",
    kind: "text",
    title: "副歌视觉标语",
    x: 245,
    y: 300,
    w: 270,
    h: 112,
    textContent: "SONARA · 听见旋律的流动光影",
    accentColor: "#0284C7",
  },
];

export const CanvasStudio: React.FC<Props> = ({
  modelCatalog,
  incomingImage,
  onConsumedIncomingImage,
  onImagesChanged,
  onCatalogSynced,
  onJobCreated,
}) => {
  const { notify } = useToast();
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [nodes, setNodes] = useState<CanvasNode[]>(STARTER_NODES);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const dragOffset = useRef({ dx: 0, dy: 0 });
  const panningRef = useRef<{ active: boolean; sx: number; sy: number; ox: number; oy: number }>({
    active: false,
    sx: 0,
    sy: 0,
    ox: 0,
    oy: 0,
  });

  // Dock state
  const [dockMode, setDockMode] = useState<"generate" | "fuse" | "compose_mv">("generate");
  const [prompt, setPrompt] = useState("");
  const [imageModel, setImageModel] = useState(modelCatalog?.default_image_model || "gpt-image-2.6");
  const [size, setSize] = useState("1536x1024");
  const [busy, setBusy] = useState(false);

  // Gallery drawer & Audio attachment for MV synthesis
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [galleryItems, setGalleryItems] = useState<GeneratedImage[]>([]);
  const [mvAudio, setMvAudio] = useState<UploadReference | null>(null);
  const [mvTitle, setMvTitle] = useState("画布合成 MV");
  const [uploadingAudio, setUploadingAudio] = useState(false);

  useEffect(() => {
    void api.listImages().then(setGalleryItems).catch(() => {});
  }, []);

  useEffect(() => {
    if (!incomingImage) return;
    const id = `sent-${incomingImage.id}-${Date.now()}`;
    setNodes((prev) => [
      ...prev,
      {
        id,
        kind: "image",
        title: (incomingImage.prompt || "已导入画布作品").slice(0, 22),
        x: 130 + (prev.length % 4) * 55,
        y: 110 + (prev.length % 3) * 45,
        w: 286,
        h: 190,
        imageUrl: mediaUrl(incomingImage.content_url),
        uploadId: incomingImage.id,
        prompt: incomingImage.prompt,
      },
    ]);
    setSelectedIds([id]);
    onConsumedIncomingImage?.();
    notify("已将图片放置到画布，可拖动排布或勾选多图融合", "success");
  }, [incomingImage, onConsumedIncomingImage, notify]);

  const selectedImageNodes = useMemo(
    () => nodes.filter((n) => selectedIds.includes(n.id) && n.kind === "image"),
    [nodes, selectedIds],
  );
  const fuseableNodes = useMemo(
    () => selectedImageNodes.filter((n) => Boolean(n.uploadId)),
    [selectedImageNodes],
  );

  // Auto-switch to fuse mode hint when user selects 2+ generated/uploaded images
  useEffect(() => {
    if (fuseableNodes.length >= 2 && dockMode === "generate") {
      setDockMode("fuse");
    }
  }, [fuseableNodes.length, dockMode]);

  const handleSyncModels = async () => {
    const synced = await api.syncModels();
    onCatalogSynced(synced);
    notify("已同步最新在线生图模型", "success");
  };

  const toggleSelect = (id: string, multi: boolean) => {
    setSelectedIds((prev) => {
      if (multi) {
        return prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      }
      return prev.length === 1 && prev[0] === id ? [] : [id];
    });
  };

  const onNodePointerDown = (e: React.PointerEvent, node: CanvasNode) => {
    if ((e.target as HTMLElement).closest("button, input, textarea")) return;
    e.stopPropagation();
    setDraggingId(node.id);
    dragOffset.current = {
      dx: e.clientX / zoom - node.x,
      dy: e.clientY / zoom - node.y,
    };
  };

  const onStagePointerDown = (e: React.PointerEvent) => {
    if (e.target !== stageRef.current && !(e.target as HTMLElement).dataset.canvasBg) return;
    setSelectedIds([]);
    panningRef.current = {
      active: true,
      sx: e.clientX,
      sy: e.clientY,
      ox: pan.x,
      oy: pan.y,
    };
  };

  const onStagePointerMove = (e: React.PointerEvent) => {
    if (draggingId) {
      const nx = Math.round(e.clientX / zoom - dragOffset.current.dx);
      const ny = Math.round(e.clientY / zoom - dragOffset.current.dy);
      setNodes((prev) => prev.map((n) => (n.id === draggingId ? { ...n, x: nx, y: ny } : n)));
      return;
    }
    if (panningRef.current.active) {
      setPan({
        x: panningRef.current.ox + (e.clientX - panningRef.current.sx),
        y: panningRef.current.oy + (e.clientY - panningRef.current.sy),
      });
    }
  };

  const onStagePointerUp = () => {
    setDraggingId(null);
    panningRef.current.active = false;
  };

  const addTextNode = () => {
    const id = `text-${Date.now()}`;
    setNodes((prev) => [
      ...prev,
      {
        id,
        kind: "text",
        title: "文字图层",
        x: 160 + (prev.length % 4) * 40,
        y: 140 + (prev.length % 3) * 40,
        w: 250,
        h: 108,
        textContent: "点击输入歌词或分镜标题",
        accentColor: "#0052FF",
      },
    ]);
    setSelectedIds([id]);
  };

  const handleUploadImageToCanvas = async (file: File) => {
    const err = validateCanvasImage(file);
    if (err) {
      notify(err, "error");
      return;
    }
    setBusy(true);
    try {
      const uploaded = await api.uploadFile(file);
      const id = `upload-${uploaded.id}`;
      const nextNode: CanvasNode = {
        id,
        kind: "image",
        title: uploaded.filename.slice(0, 22),
        x: 120 + (nodes.length % 4) * 55,
        y: 110 + (nodes.length % 3) * 45,
        w: 276,
        h: 184,
        imageUrl: mediaUrl(uploaded.content_url),
        uploadId: uploaded.id,
      };
      setNodes((prev) => [...prev, nextNode]);
      setSelectedIds((prev) => [...prev, id]);
      notify(`已导入「${uploaded.filename}」到画布，可直接参与多图融合`, "success");
    } catch (e) {
      notify((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleAddGalleryItem = (item: GeneratedImage) => {
    const id = `gal-${item.id}-${Date.now()}`;
    setNodes((prev) => [
      ...prev,
      {
        id,
        kind: "image",
        title: (item.prompt || "图库视觉帧").slice(0, 22),
        x: 140 + (prev.length % 4) * 55,
        y: 120 + (prev.length % 3) * 45,
        w: 276,
        h: 184,
        imageUrl: mediaUrl(item.content_url),
        uploadId: item.id,
        prompt: item.prompt,
      },
    ]);
    setSelectedIds((prev) => [...prev, id]);
    setGalleryOpen(false);
    notify("已添加到画布，可拖动排布或勾选融合", "success");
  };

  const handleGenerateOnCanvas = async () => {
    if (!prompt.trim()) {
      notify("请先输入画面创意提示词", "error");
      return;
    }
    setBusy(true);
    try {
      const res = await api.generateImage({
        prompt: prompt.trim(),
        model: imageModel,
        size,
        quality: "high",
        output_format: "png",
      });
      const id = `gen-${res.id}`;
      const w = size === "1024x1536" ? 210 : size === "1024x1024" ? 240 : 292;
      const h = size === "1024x1536" ? 290 : size === "1024x1024" ? 240 : 194;
      setNodes((prev) => [
        ...prev,
        {
          id,
          kind: "image",
          title: prompt.trim().slice(0, 22),
          x: 130 + (prev.length % 4) * 60,
          y: 100 + (prev.length % 3) * 50,
          w,
          h,
          imageUrl: mediaUrl(res.content_url),
          uploadId: res.id,
          prompt: prompt.trim(),
        },
      ]);
      setSelectedIds([id]);
      setPrompt("");
      void api.listImages().then(setGalleryItems).catch(() => {});
      void onImagesChanged?.();
      notify("生图完成，已放置在画布上！", "success");
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleFuseSelected = async () => {
    if (fuseableNodes.length === 0) {
      notify("请先勾选至少 1 张画布中「AI 生成」或「本地上传」的图片（示例卡片需先上传/生成）", "error");
      return;
    }
    if (!prompt.trim()) {
      notify("请描述融合或重绘的画面要求，例如：融合两张画面的光影与构图", "error");
      return;
    }
    setBusy(true);
    try {
      const res = await api.editImage({
        prompt: prompt.trim(),
        source_image_ids: fuseableNodes.map((n) => n.uploadId!),
        model: imageModel,
        size,
        quality: "high",
        output_format: "png",
      });
      const maxX = Math.max(...fuseableNodes.map((n) => n.x + n.w));
      const avgY = Math.round(fuseableNodes.reduce((acc, n) => acc + n.y, 0) / fuseableNodes.length);
      const id = `fused-${res.id}`;
      setNodes((prev) => [
        ...prev,
        {
          id,
          kind: "image",
          title: `融合合成 · ${prompt.trim().slice(0, 14)}`,
          x: maxX + 76,
          y: avgY,
          w: 300,
          h: 200,
          imageUrl: mediaUrl(res.content_url),
          uploadId: res.id,
          prompt: prompt.trim(),
          parentIds: fuseableNodes.map((n) => n.id),
        },
      ]);
      setSelectedIds([id]);
      setPrompt("");
      void api.listImages().then(setGalleryItems).catch(() => {});
      void onImagesChanged?.();
      notify(`已完成 ${fuseableNodes.length} 图融合合成，新图层已连线生成！`, "success");
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleExportCompositePng = async () => {
    if (nodes.length === 0) return;
    const minX = Math.min(...nodes.map((n) => n.x)) - 40;
    const minY = Math.min(...nodes.map((n) => n.y)) - 40;
    const maxX = Math.max(...nodes.map((n) => n.x + n.w)) + 40;
    const maxY = Math.max(...nodes.map((n) => n.y + n.h)) + 40;
    const cw = Math.max(800, Math.min(2400, maxX - minX));
    const ch = Math.max(500, Math.min(1600, maxY - minY));

    const canvas = document.createElement("canvas");
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const bg = ctx.createLinearGradient(0, 0, cw, ch);
    bg.addColorStop(0, "#ffffff");
    bg.addColorStop(1, "#eff7ff");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, cw, ch);

    for (const node of nodes) {
      const rx = node.x - minX;
      const ry = node.y - minY;
      if (node.kind === "image" && node.imageUrl) {
        try {
          const img = new Image();
          img.crossOrigin = "anonymous";
          await new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = () => reject(new Error("load failed"));
            img.src = node.imageUrl!;
          });
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(rx, ry, node.w, node.h, 16);
          ctx.clip();
          ctx.drawImage(img, rx, ry, node.w, node.h);
          ctx.restore();
        } catch {
          // skip cross-origin failures gracefully
        }
      } else if (node.kind === "text") {
        ctx.save();
        ctx.fillStyle = "rgba(255,255,255,0.92)";
        ctx.strokeStyle = "#bae6fd";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(rx, ry, node.w, node.h, 16);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#0f172a";
        ctx.font = "600 18px system-ui, -apple-system, sans-serif";
        ctx.fillText(node.textContent || "", rx + 18, ry + node.h / 2 + 6, node.w - 36);
        ctx.restore();
      }
    }

    const link = document.createElement("a");
    link.download = `sonara-canvas-${Date.now()}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
    notify("已将画布所有图层合成导出为高清 PNG！", "success");
  };

  const handleComposeMVFromCanvas = async () => {
    if (!mvAudio) {
      notify("合成 MV 前请先上传一首歌曲音频", "error");
      return;
    }
    setBusy(true);
    try {
      const targetNodes = selectedIds.length > 0 ? nodes.filter((n) => selectedIds.includes(n.id)) : nodes;
      const promptFragments = targetNodes
        .map((n) => (n.kind === "text" ? n.textContent : n.prompt || n.title))
        .filter(Boolean)
        .join("；");
      const job = await api.createJob({
        title: mvTitle.trim() || "画布合成 MV",
        artist: "",
        audio_upload_id: mvAudio.id,
        lyrics_text: "",
        custom_style: {
          name: "创意画布定制视觉",
          description: "由 Sonara 创意画布多图层编排合成",
          visual_prompt:
            promptFragments || "Sonara blue-white crystalline cinema stage with volumetric light waves",
          negative_prompt: "watermark, blurry, low quality",
          render_mode: "hybrid_image",
          aspect_ratio: size === "1024x1536" ? "9:16" : size === "1024x1024" ? "1:1" : "16:9",
          fps: 30,
          palette: {
            background: "#081226",
            primary: "#2563EB",
            secondary: "#38BDF8",
            accent: "#60A5FA",
            text: "#F8FAFC",
          },
          typography: {
            font_family: "Inter, PingFang SC, sans-serif",
            lyric_style: "",
            title_weight: 700,
            uppercase: false,
          },
          motion_config: {
            beat_reactivity: 0.78,
            camera_motion: 0.72,
            visual_density: 0.7,
            transition_style: "",
            shader_mood: "",
            spectrum_enabled: true,
            particles_enabled: true,
          },
          code_directives: promptFragments,
          reference_image_ids: targetNodes.filter((n) => n.uploadId).map((n) => n.uploadId!),
          is_favorite: false,
        },
        provider_name: modelCatalog?.default_provider || "openai",
        model_name: modelCatalog?.default_model || "gpt-6.3-astra",
        review_provider_name: modelCatalog?.default_review_provider || "openai",
        review_model_name: modelCatalog?.default_review_model || "gpt-6.3-astra",
        image_model_name: imageModel,
      });
      onJobCreated(job);
      notify(`画布分镜已送入后台队列！《${job.title}》开始实时渲染`, "success");
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  const resizeNode = (id: string, delta: number) => {
    setNodes((prev) =>
      prev.map((n) =>
        n.id === id
          ? {
              ...n,
              w: Math.max(180, Math.min(520, Math.round(n.w * delta))),
              h: Math.max(96, Math.min(440, Math.round(n.h * delta))),
            }
          : n,
      ),
    );
  };

  const deleteNode = (id: string) => {
    setNodes((prev) => prev.filter((n) => n.id !== id));
    setSelectedIds((prev) => prev.filter((x) => x !== id));
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-[0_14px_40px_-24px_rgba(15,23,42,0.16)] seed-step-in">
      {/* Top Precision Canvas Toolbar */}
      <div className="shrink-0 px-3.5 py-2 bg-white/95 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 z-20">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-sky-50 border border-sky-100 flex items-center justify-center text-sky-600">
            <Layers className="w-3.5 h-3.5" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-900">创意画布</div>
            <div className="text-[10px] text-slate-400">
              自由拖拽排布 · 多选 AI 融合生图 · 一键合成 MV
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={addTextNode}
            className="seed-btn-ghost px-2.5 py-1.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1"
          >
            <Type className="w-3.5 h-3.5 text-sky-600" />
            文字图层
          </button>

          <label className="seed-btn-ghost px-2.5 py-1.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer">
            <Upload className="w-3.5 h-3.5 text-sky-600" />
            导入图片
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleUploadImageToCanvas(f);
                e.currentTarget.value = "";
              }}
            />
          </label>

          <button
            type="button"
            onClick={() => setGalleryOpen((p) => !p)}
            className={`px-2.5 py-1.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 transition ${
              galleryOpen ? "bg-sky-100 text-sky-700 border border-sky-200" : "seed-btn-ghost"
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5 text-sky-600" />
            图库 ({galleryItems.length})
          </button>

          <div className="h-4 w-px bg-slate-200 mx-0.5" />

          <div className="inline-flex items-center gap-0.5 bg-slate-100/90 rounded-full p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.1).toFixed(2))))}
              className="p-1 rounded-full hover:bg-white text-slate-600 transition"
              title="缩小"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              className="px-2 py-0.5 font-mono text-[10.5px] text-slate-700 hover:bg-white rounded-full transition"
              title="重置视图"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.8, Number((z + 0.1).toFixed(2))))}
              className="p-1 rounded-full hover:bg-white text-slate-600 transition"
              title="放大"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleExportCompositePng()}
            className="seed-btn-soft px-3 py-1.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" />
            导出合成图
          </button>
        </div>
      </div>

      {/* Infinite Dotted Interactive Artboard */}
      <div
        ref={stageRef}
        data-canvas-bg="1"
        onPointerDown={onStagePointerDown}
        onPointerMove={onStagePointerMove}
        onPointerUp={onStagePointerUp}
        onPointerLeave={onStagePointerUp}
        className="relative flex-1 min-h-0 overflow-hidden canvas-dot-bg cursor-grab active:cursor-grabbing select-none"
      >
        {/* Optional Slide-over Gallery Drawer */}
        {galleryOpen ? (
          <div className="absolute top-3 right-3 z-30 w-64 max-h-[68%] overflow-y-auto rounded-2xl bg-white/95 backdrop-blur-xl border border-slate-200 shadow-xl p-3 space-y-2 seed-pop-in">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
              <span>从视觉图库拖入</span>
              <button type="button" onClick={() => setGalleryOpen(false)} className="text-[11px] text-slate-400 hover:text-slate-700">
                关闭
              </button>
            </div>
            {galleryItems.length === 0 ? (
              <div className="text-[11px] text-slate-400 py-6 text-center">
                暂无历史生图，可直接在下方画布生图
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {galleryItems.slice(0, 12).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleAddGalleryItem(item)}
                    className="group relative rounded-xl overflow-hidden aspect-square border border-slate-200 hover:border-sky-400 transition"
                  >
                    <img src={mediaUrl(item.content_url)} alt={item.prompt} className="w-full h-full object-cover group-hover:scale-105 transition" />
                    <span className="absolute inset-x-0 bottom-0 bg-slate-950/60 text-white text-[9.5px] px-1.5 py-0.5 truncate">
                      + 加入画布
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {/* Transformed Infinite Layer Plane */}
        <div
          data-canvas-bg="1"
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            transformOrigin: "0 0",
          }}
          className="absolute inset-0"
        >
          {/* SVG Fusion Flow Connectors */}
          <svg className="absolute inset-0 w-[3000px] h-[2000px] pointer-events-none overflow-visible">
            {nodes.flatMap((node) =>
              (node.parentIds || []).map((pid) => {
                const parent = nodes.find((n) => n.id === pid);
                if (!parent) return null;
                const x1 = parent.x + parent.w;
                const y1 = parent.y + parent.h / 2;
                const x2 = node.x;
                const y2 = node.y + node.h / 2;
                const cx = (x1 + x2) / 2;
                return (
                  <path
                    key={`${pid}-${node.id}`}
                    d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke="#38BDF8"
                    strokeWidth={2}
                    strokeDasharray="6 4"
                    opacity={0.75}
                  />
                );
              }),
            )}
          </svg>

          {/* Draggable Visual & Text Nodes */}
          {nodes.map((node) => {
            const selected = selectedIds.includes(node.id);
            const selOrder = selectedIds.indexOf(node.id) + 1;
            return (
              <div
                key={node.id}
                onPointerDown={(e) => onNodePointerDown(e, node)}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleSelect(node.id, e.shiftKey || e.metaKey || e.ctrlKey);
                }}
                style={{
                  left: node.x,
                  top: node.y,
                  width: node.w,
                  height: node.h,
                }}
                className={`group absolute rounded-2xl transition-shadow cursor-move ${
                  selected
                    ? "ring-2 ring-sky-500 shadow-[0_20px_44px_-16px_rgba(2,132,199,0.45)] z-20"
                    : "ring-1 ring-slate-200/90 hover:ring-sky-300 shadow-[0_10px_28px_-14px_rgba(15,23,42,0.18)] z-10"
                }`}
              >
                {/* Floating Node Header Controls */}
                <div className="absolute -top-7 left-0 right-0 flex items-center justify-between gap-1 text-[10.5px]">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/95 border border-slate-200/80 text-slate-700 font-medium shadow-xs truncate max-w-[72%]">
                    <Move className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                    <span className="truncate">{node.title}</span>
                  </span>

                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSelect(node.id, true);
                      }}
                      title="多选以融合合成"
                      className={`w-5 h-5 rounded-full flex items-center justify-center border shadow-xs ${
                        selected
                          ? "bg-sky-500 border-sky-500 text-white"
                          : "bg-white border-slate-200 text-slate-500 hover:border-sky-400"
                      }`}
                    >
                      <Check className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        resizeNode(node.id, 1.15);
                      }}
                      title="放大图层"
                      className="w-5 h-5 rounded-full bg-white border border-slate-200 text-slate-500 hover:text-sky-600 flex items-center justify-center shadow-xs"
                    >
                      <Maximize2 className="w-2.5 h-2.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        resizeNode(node.id, 0.87);
                      }}
                      title="缩小图层"
                      className="w-5 h-5 rounded-full bg-white border border-slate-200 text-slate-500 hover:text-sky-600 flex items-center justify-center shadow-xs"
                    >
                      <Minimize2 className="w-2.5 h-2.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteNode(node.id);
                      }}
                      title="移除图层"
                      className="w-5 h-5 rounded-full bg-white border border-slate-200 text-slate-400 hover:text-rose-500 flex items-center justify-center shadow-xs"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  </div>
                </div>

                {/* Selection Order Badge */}
                {selected ? (
                  <span className="absolute top-2 left-2 z-20 px-1.5 py-0.5 rounded-full bg-sky-500 text-white font-mono text-[10px] font-semibold shadow-sm">
                    #{selOrder}
                  </span>
                ) : null}

                {/* Node Body */}
                {node.kind === "image" ? (
                  <div className="w-full h-full rounded-2xl overflow-hidden bg-slate-100 relative">
                    <img
                      src={node.imageUrl}
                      alt={node.title}
                      draggable={false}
                      className="w-full h-full object-cover pointer-events-none"
                    />
                    {node.uploadId ? (
                      <span className="absolute bottom-2 right-2 text-[9.5px] px-1.5 py-0.5 rounded-full bg-slate-950/60 text-sky-100 backdrop-blur-sm">
                        可融合
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <div className="w-full h-full rounded-2xl bg-white/95 backdrop-blur-md p-3.5 flex flex-col justify-center">
                    <textarea
                      value={node.textContent || ""}
                      onChange={(e) =>
                        setNodes((prev) =>
                          prev.map((n) => (n.id === node.id ? { ...n, textContent: e.target.value } : n)),
                        )
                      }
                      rows={2}
                      className="w-full bg-transparent text-sm font-semibold text-slate-900 text-center resize-none focus:outline-none leading-snug"
                    />
                    <span className="text-[10px] text-center text-sky-600/80 mt-1">可编辑文字 / 歌词图层</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Floating Bottom Seedance Canvas Action Dock */}
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 w-[calc(100%-24px)] max-w-[780px]">
          <div className="rounded-2xl bg-white/95 backdrop-blur-2xl border border-slate-200/90 shadow-[0_22px_54px_-18px_rgba(15,23,42,0.22)] p-3 space-y-2.5">
            {/* Mode Pills */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="seed-segmented text-[11.5px]">
                {(
                  [
                    ["generate", "画布生图", Sparkles],
                    ["fuse", `多图融合 (${fuseableNodes.length})`, Wand2],
                    ["compose_mv", "合成 MV 视频", Film],
                  ] as const
                ).map(([m, label, Icon]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setDockMode(m)}
                    className={`px-3 py-1 rounded-full inline-flex items-center gap-1.5 font-medium transition ${
                      dockMode === m
                        ? "bg-slate-900 text-white shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <div className="w-[148px]">
                  <SeedSelect
                    value={size}
                    options={ASPECT_OPTIONS}
                    onChange={setSize}
                    direction="up"
                    align="right"
                    compact
                  />
                </div>
                <div className="w-[170px]">
                  <ModelPickerPopover
                    kind="image"
                    catalog={modelCatalog}
                    model={imageModel}
                    onChange={setImageModel}
                    onSync={handleSyncModels}
                    direction="up"
                    align="right"
                    compact
                  />
                </div>
              </div>
            </div>

            {dockMode === "compose_mv" ? (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={mvTitle}
                  onChange={(e) => setMvTitle(e.target.value)}
                  placeholder="输入成片 MV 标题"
                  className="seed-input rounded-xl px-3 py-2 text-xs flex-1 min-w-[160px]"
                />
                <label className="seed-btn-ghost px-3.5 py-2 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0">
                  {uploadingAudio ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Music2 className="w-3.5 h-3.5 text-sky-600" />}
                  <span className="max-w-[160px] truncate">{mvAudio ? mvAudio.filename : "上传歌曲音频"}</span>
                  <input
                    type="file"
                    accept=".wav,.mp3,.flac,.m4a,.ogg,.aac,audio/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.currentTarget.value = "";
                      if (!f) return;
                      const err = validateAudioFile(f);
                      if (err) {
                        notify(err, "error");
                        return;
                      }
                      setUploadingAudio(true);
                      try {
                        const ref = await api.uploadFile(f);
                        setMvAudio(ref);
                        notify(`已绑定音频 ${ref.filename}`, "success");
                      } catch (ex) {
                        notify((ex as Error).message, "error");
                      } finally {
                        setUploadingAudio(false);
                      }
                    }}
                  />
                </label>
                <button
                  type="button"
                  disabled={busy || !mvAudio}
                  onClick={() => void handleComposeMVFromCanvas()}
                  className="seed-btn px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Film className="w-3.5 h-3.5" />}
                  一键合成 MV
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <input
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void (dockMode === "fuse" ? handleFuseSelected() : handleGenerateOnCanvas());
                    }
                  }}
                  placeholder={
                    dockMode === "fuse"
                      ? `已选 ${fuseableNodes.length} 张画布图片（按住 Shift 可多选），输入融合合成指令...`
                      : "描述你想生成的画面，AI 将直接生成并放置到画布中..."
                  }
                  className="seed-input flex-1 rounded-xl px-3.5 py-2 text-xs"
                />
                <button
                  type="button"
                  disabled={busy || !prompt.trim()}
                  onClick={() => void (dockMode === "fuse" ? handleFuseSelected() : handleGenerateOnCanvas())}
                  className="seed-btn px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  {dockMode === "fuse" ? "融合合成" : "生成图层"}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
