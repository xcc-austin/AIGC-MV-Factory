import React, { useEffect, useState } from "react";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Film,
  ImagePlus,
  Layers,
  Sparkles,
  X,
} from "lucide-react";
import { mediaUrl } from "@/lib/api";
import type { GeneratedImage, MVJob } from "@/lib/types";

interface ImageLightboxProps {
  image: GeneratedImage | null;
  onClose: () => void;
  onUseAsReference?: (img: GeneratedImage) => void;
  onSendToCanvas?: (img: GeneratedImage) => void;
}

export const ImageLightboxModal: React.FC<ImageLightboxProps> = ({
  image,
  onClose,
  onUseAsReference,
  onSendToCanvas,
}) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!image) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [image, onClose]);

  if (!image) return null;

  const copyPrompt = () => {
    void navigator.clipboard.writeText(image.prompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-md flex items-center justify-center p-4 sm:p-6 seed-pop-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[1040px] max-h-[88vh] rounded-[26px] bg-white border border-slate-200/90 shadow-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12"
      >
        {/* Left: Full HD Image Stage */}
        <div className="lg:col-span-7 bg-[#0b1324] flex items-center justify-center p-4 min-h-[280px] max-h-[55vh] lg:max-h-[88vh] relative">
          <img
            src={mediaUrl(image.content_url)}
            alt={image.prompt}
            className="max-w-full max-h-full object-contain rounded-xl shadow-2xl"
          />
          <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full text-[10.5px] font-medium bg-white/15 backdrop-blur-md text-white border border-white/15">
            {image.operation === "edit" ? "图生图 / 融合" : "文生图"}
          </span>
        </div>

        {/* Right: Complete Unclipped Prompt & Actions */}
        <div className="lg:col-span-5 flex flex-col justify-between p-5 sm:p-6 max-h-[88vh] overflow-y-auto bg-white">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-7 h-7 rounded-xl bg-sky-50 border border-sky-100 flex items-center justify-center text-sky-600 shrink-0">
                  <Sparkles className="w-3.5 h-3.5" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900">视觉作品详情</div>
                  <div className="text-[10.5px] text-slate-400 font-mono truncate">
                    {image.created_at ? new Date(image.created_at).toLocaleString("zh-CN") : ""}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
                title="关闭预览"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Metadata Pills */}
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <span className="px-2.5 py-1 rounded-full bg-sky-50 text-sky-700 border border-sky-100 font-mono">
                {image.model}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 font-mono">
                {image.size}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-600">
                {image.quality === "high" ? "超清画质" : image.quality === "low" ? "快速预览" : "标准画质"}
              </span>
            </div>

            {/* Complete Scrollable Prompt */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-600">完整提示词</span>
                <button
                  type="button"
                  onClick={copyPrompt}
                  className="text-[11px] text-sky-600 hover:text-sky-700 inline-flex items-center gap-1 font-medium"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  {copied ? "已复制" : "复制提示词"}
                </button>
              </div>
              <div className="rounded-2xl bg-slate-50 border border-slate-100 p-3.5 text-xs text-slate-700 leading-relaxed whitespace-pre-wrap break-words max-h-56 overflow-y-auto">
                {image.prompt}
              </div>
            </div>

            {image.revised_prompt && image.revised_prompt !== image.prompt ? (
              <div className="space-y-1.5">
                <span className="text-[11px] font-semibold text-slate-500">模型润色描述</span>
                <div className="rounded-xl bg-sky-50/45 border border-sky-100 p-3 text-[11.5px] text-slate-600 leading-relaxed whitespace-pre-wrap break-words max-h-36 overflow-y-auto">
                  {image.revised_prompt}
                </div>
              </div>
            ) : null}
          </div>

          {/* Action Footer */}
          <div className="pt-4 mt-4 border-t border-slate-100 flex flex-wrap items-center gap-2">
            {onUseAsReference ? (
              <button
                type="button"
                onClick={() => {
                  onUseAsReference(image);
                  onClose();
                }}
                className="seed-btn-ghost flex-1 px-3 py-2 rounded-full text-xs font-medium inline-flex items-center justify-center gap-1.5"
              >
                <ImagePlus className="w-3.5 h-3.5 text-sky-600" />
                设为参考图
              </button>
            ) : null}
            {onSendToCanvas ? (
              <button
                type="button"
                onClick={() => {
                  onSendToCanvas(image);
                  onClose();
                }}
                className="seed-btn-soft flex-1 px-3 py-2 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Layers className="w-3.5 h-3.5" />
                发送到画布
              </button>
            ) : null}
            <a
              href={mediaUrl(image.content_url)}
              download={`sonara-${image.id}.${image.output_format || "png"}`}
              className="seed-btn w-full px-4 py-2.5 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              下载高清原图
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};

interface VideoLightboxProps {
  job: MVJob | null;
  onClose: () => void;
  onOpenInFactory?: (jobId: string) => void;
}

export const VideoLightboxModal: React.FC<VideoLightboxProps> = ({
  job,
  onClose,
  onOpenInFactory,
}) => {
  useEffect(() => {
    if (!job) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [job, onClose]);

  if (!job) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-md flex items-center justify-center p-4 sm:p-6 seed-pop-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[920px] rounded-[26px] bg-white border border-slate-200 shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-sky-50 border border-sky-100 text-sky-600 flex items-center justify-center shrink-0">
              <Film className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 truncate">{job.title}</div>
              <div className="text-[11px] text-slate-400 font-mono truncate">
                {job.style_snapshot?.aspect_ratio || "16:9"} · {job.style_snapshot?.fps || 30}fps ·{" "}
                {job.style_snapshot?.render_mode === "pure_code" ? "纯代码引擎" : "混合渲染"} · {job.model_name || "Auto"}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="bg-slate-950 aspect-video flex items-center justify-center">
          {job.output_video_url ? (
            <video
              src={mediaUrl(job.output_video_url)}
              controls
              autoPlay
              className="w-full h-full object-contain"
            />
          ) : (
            <div className="text-center text-slate-400 text-xs p-6 space-y-2">
              <Film className="w-8 h-8 mx-auto opacity-50" />
              <div>视频成片尚未渲染完成，可前往视频工坊查看分镜与代码进度</div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-white flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-slate-500 truncate max-w-md">
            {job.storyboard?.concept_summary || job.current_message}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenInFactory ? (
              <button
                type="button"
                onClick={() => {
                  onOpenInFactory(job.id);
                  onClose();
                }}
                className="seed-btn-ghost px-3.5 py-2 rounded-full text-xs font-medium inline-flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5 text-sky-600" />
                查看分镜与代码
              </button>
            ) : null}
            {job.output_video_url ? (
              <a
                href={mediaUrl(job.output_video_url)}
                download={`${job.title || job.id}.mp4`}
                className="seed-btn px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                下载 MP4
              </a>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
};
