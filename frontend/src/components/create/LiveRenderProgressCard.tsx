import React from "react";
import {
  CheckCircle2,
  Code2,
  Film,
  Image as ImageIcon,
  Layers,
  ListChecks,
  Loader2,
  Music2,
  Sparkles,
  Wand2,
  XCircle,
} from "lucide-react";
import { mediaUrl } from "@/lib/api";
import type { MVJob } from "@/lib/types";

interface Props {
  job: MVJob;
  onBackgroundContinue?: () => void;
  onOpenQueue: () => void;
  onOpenFactory: () => void;
}

const PIPELINE_STEPS = [
  { key: "audio", label: "声学节拍分析", icon: Music2, statuses: ["queued", "analyzing_audio"] },
  { key: "plan", label: "导演分镜规划", icon: Layers, statuses: ["planning_storyboard"] },
  { key: "assets", label: "视觉底图生图", icon: ImageIcon, statuses: ["generating_assets"] },
  { key: "code", label: "代码引擎编写", icon: Code2, statuses: ["writing_code", "fixing_code"] },
  { key: "render", label: "实时帧渲染与审片", icon: Film, statuses: ["rendering_preview", "visual_qa", "rendering_final"] },
  { key: "done", label: "成片合成完成", icon: Sparkles, statuses: ["completed"] },
] as const;

const STATUS_INDEX: Record<string, number> = {
  queued: 0,
  analyzing_audio: 0,
  planning_storyboard: 1,
  generating_assets: 2,
  writing_code: 3,
  rendering_preview: 4,
  visual_qa: 4,
  fixing_code: 3,
  rendering_final: 4,
  completed: 5,
  failed: 5,
  cancelled: 5,
};

export const LiveRenderProgressCard: React.FC<Props> = ({
  job,
  onBackgroundContinue,
  onOpenQueue,
  onOpenFactory,
}) => {
  const isCompleted = job.status === "completed";
  const isFailed = job.status === "failed" || job.status === "cancelled";
  const isRunning = !isCompleted && !isFailed;
  const activeStepIdx = STATUS_INDEX[job.status] ?? 0;
  const isPureCode = job.style_snapshot?.render_mode === "pure_code";
  const recentLogs = (job.stage_logs || []).slice(-4);
  const previewImgs = (job.preview_still_urls || []).slice(0, 3);
  const generatedImgs = (job.generated_assets || []).slice(0, 3);

  return (
    <div className="rounded-2xl bg-white border border-sky-200/90 shadow-[0_18px_46px_-22px_rgba(2,132,199,0.3)] overflow-hidden seed-step-in">
      {/* Top Status & Non-Destructive Queue Header */}
      <div className="px-4 py-3 bg-gradient-to-r from-[#f6fbff] via-white to-[#eef7ff] border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
              isCompleted
                ? "bg-emerald-50 text-emerald-600 border border-emerald-200"
                : isFailed
                  ? "bg-rose-50 text-rose-600 border border-rose-200"
                  : "bg-sky-50 text-sky-600 border border-sky-200"
            }`}
          >
            {isCompleted ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : isFailed ? (
              <XCircle className="w-4 h-4" />
            ) : (
              <Loader2 className="w-4 h-4 animate-spin" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold text-slate-900 truncate">{job.title}</span>
              <span
                className={`text-[10px] font-medium px-2 py-0.5 rounded-full shrink-0 ${
                  isCompleted
                    ? "bg-emerald-50 text-emerald-700"
                    : isFailed
                      ? "bg-rose-50 text-rose-600"
                      : "bg-sky-100/80 text-sky-700"
                }`}
              >
                {isCompleted ? "渲染完成" : isFailed ? "已中止" : "实时渲染中"}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 truncate mt-0.5">
              {job.current_message || "正在流水线排队执行..."}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isRunning ? (
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[10.5px] text-emerald-700 bg-emerald-50/90 border border-emerald-200/80 px-2.5 py-1 rounded-full">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              后台队列运行中 · 退出不取消
            </span>
          ) : null}
          <span className="text-sm font-mono font-bold text-sky-600">{job.stage_progress}%</span>
        </div>
      </div>

      {/* Animated Progress Bar */}
      <div className="h-1.5 bg-sky-100/80 overflow-hidden">
        <div
          className={`h-full transition-all duration-500 ${
            isCompleted
              ? "bg-emerald-500"
              : isFailed
                ? "bg-rose-400"
                : "bg-gradient-to-r from-[#0052FF] via-sky-500 to-cyan-400 seed-progress-beam"
          }`}
          style={{ width: `${Math.max(isCompleted ? 100 : 6, job.stage_progress)}%` }}
        />
      </div>

      <div className="p-4 space-y-4">
        {/* 6-Stage Interactive Pipeline Stepper */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {PIPELINE_STEPS.map((step, idx) => {
            const Icon = step.icon;
            const skipped = step.key === "assets" && isPureCode;
            const done = isCompleted || (!isFailed && idx < activeStepIdx);
            const active = isRunning && idx === activeStepIdx;
            return (
              <div
                key={step.key}
                className={`rounded-xl px-2.5 py-2 border transition-all ${
                  skipped
                    ? "bg-slate-50/70 border-slate-100 opacity-60"
                    : active
                      ? "bg-sky-50/90 border-sky-300 shadow-[0_6px_18px_-10px_rgba(2,132,199,0.4)]"
                      : done
                        ? "bg-emerald-50/45 border-emerald-200/70"
                        : "bg-slate-50/60 border-slate-100"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <Icon
                    className={`w-3.5 h-3.5 ${
                      skipped
                        ? "text-slate-400"
                        : active
                          ? "text-sky-600"
                          : done
                            ? "text-emerald-600"
                            : "text-slate-400"
                    }`}
                  />
                  {skipped ? (
                    <span className="text-[9px] text-slate-400">纯码跳过</span>
                  ) : active ? (
                    <Loader2 className="w-3 h-3 text-sky-500 animate-spin" />
                  ) : done ? (
                    <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                  ) : (
                    <span className="text-[9px] font-mono text-slate-300">0{idx + 1}</span>
                  )}
                </div>
                <div
                  className={`text-[11px] font-medium mt-1.5 truncate ${
                    active ? "text-sky-800" : done ? "text-slate-800" : "text-slate-500"
                  }`}
                >
                  {step.label}
                </div>
              </div>
            );
          })}
        </div>

        {/* Real-Time Visual Render Viewport / Final Video */}
        {job.output_video_url ? (
          <video
            src={mediaUrl(job.output_video_url)}
            controls
            className="w-full rounded-xl bg-slate-950 max-h-80 shadow-md"
          />
        ) : isRunning ? (
          <div className="rounded-xl bg-gradient-to-br from-[#07152e] via-[#0b234d] to-[#081a3a] text-white p-4 relative overflow-hidden">
            <div className="absolute inset-0 opacity-25 seed-dot-grid pointer-events-none" />
            <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1.5 min-w-0">
                <div className="inline-flex items-center gap-1.5 text-[10.5px] font-mono text-sky-300">
                  <Wand2 className="w-3 h-3" />
                  <span>LIVE RENDER ENGINE · {isPureCode ? "PURE CODE" : "HYBRID CINEMA"}</span>
                </div>
                <div className="text-sm font-medium text-white truncate">
                  {job.current_message || "正在实时编译与渲染帧序列..."}
                </div>
                <div className="flex items-center gap-3 text-[10.5px] font-mono text-sky-200/80">
                  <span>{job.generated_code_files?.length || 0} 个代码模块</span>
                  <span>·</span>
                  <span>{job.storyboard?.scenes?.length || 0} 幕分镜</span>
                  {!isPureCode ? (
                    <>
                      <span>·</span>
                      <span>{job.generated_assets?.length || 0} 张视觉底图</span>
                    </>
                  ) : null}
                </div>
              </div>

              {/* Animated Real-Time Audio/Render Equalizer Visualizer */}
              <div className="flex items-end gap-1 h-9 px-3 py-1.5 rounded-xl bg-white/10 border border-white/15 shrink-0">
                {[0, 1, 2, 3, 4, 5, 6, 7].map((bar) => (
                  <span
                    key={bar}
                    className="w-1 rounded-full bg-gradient-to-t from-sky-400 to-white seed-eq-bar"
                    style={{
                      height: `${14 + ((bar * 7) % 16)}px`,
                      animationDelay: `${bar * 110}ms`,
                    }}
                  />
                ))}
              </div>
            </div>

            {/* Live Emerging Preview Stills or Visual Assets */}
            {(previewImgs.length > 0 || generatedImgs.length > 0) ? (
              <div className="relative z-10 mt-3 pt-3 border-t border-white/10 grid grid-cols-3 gap-2">
                {(previewImgs.length > 0
                  ? previewImgs.map((u, i) => ({ url: mediaUrl(u), label: `渲染帧 #${i + 1}` }))
                  : generatedImgs.map((a, i) => ({ url: mediaUrl(a.content_url), label: `场景底图 #${i + 1}` }))
                ).map((item) => (
                  <div key={item.label} className="relative rounded-lg overflow-hidden aspect-video bg-slate-900 border border-white/15">
                    <img src={item.url} alt={item.label} className="w-full h-full object-cover" />
                    <span className="absolute bottom-1 left-1 text-[9.5px] px-1.5 py-0.5 rounded bg-slate-950/70 text-sky-100">
                      {item.label}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Live Streaming Stage Logs */}
        {recentLogs.length > 0 ? (
          <div className="rounded-xl bg-slate-50/90 border border-slate-100 px-3 py-2 space-y-1">
            {recentLogs.map((log, i) => (
              <div key={i} className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                <span className="truncate flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0" />
                  <span className="truncate">{log.message}</span>
                </span>
                <span className="text-[10px] font-mono text-slate-400 shrink-0">{log.progress}%</span>
              </div>
            ))}
          </div>
        ) : null}

        {/* Footer Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="text-[11px] text-slate-400">
            {isRunning
              ? "可随时切到其他页面或发起新创作，任务将留在后台队列持续完成"
              : isCompleted
                ? "已归档至任务队列与视频工坊，支持随时回看与下载"
                : job.error_message || "任务未完成，可在任务队列一键重试"}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isRunning && onBackgroundContinue ? (
              <button
                type="button"
                onClick={onBackgroundContinue}
                className="seed-btn-ghost px-3 py-1.5 rounded-full text-[11.5px] font-medium"
              >
                后台运行 · 新建创作
              </button>
            ) : null}
            <button
              type="button"
              onClick={onOpenQueue}
              className="seed-btn-ghost px-3 py-1.5 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1"
            >
              <ListChecks className="w-3.5 h-3.5 text-sky-600" />
              任务队列
            </button>
            <button
              type="button"
              onClick={onOpenFactory}
              className="seed-btn-soft px-3.5 py-1.5 rounded-full text-[11.5px] font-semibold"
            >
              查看分镜与代码 →
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
