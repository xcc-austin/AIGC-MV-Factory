import React, { useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Film,
  ListChecks,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Trash2,
  XCircle,
} from "lucide-react";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { VideoLightboxModal } from "@/components/common/MediaLightbox";
import { useToast } from "@/components/common/ToastProvider";
import { api } from "@/lib/api";
import type { MVJob } from "@/lib/types";

interface Props {
  jobs: MVJob[];
  onRefreshJobs: () => Promise<void>;
  onOpenJobInVideo: (jobId: string) => void;
}

const STAGE_LABEL_ZH: Record<string, string> = {
  queued: "排队等待执行",
  analyzing_audio: "声学节拍分析中",
  directing: "导演分镜规划中",
  planning_storyboard: "导演分镜规划中",
  generating_images: "生成视觉底图中",
  generating_assets: "生成视觉底图中",
  coding_scenes: "编写视频代码中",
  writing_code: "编写视频代码中",
  qa_verifying: "编译校验与审片中",
  rendering: "实时渲染成片中",
  completed: "已完成",
  failed: "执行失败",
  cancelled: "已取消",
};

export const TaskQueueView: React.FC<Props> = ({ jobs, onRefreshJobs, onOpenJobInVideo }) => {
  const { notify } = useToast();
  const runningJobs = useMemo(
    () => jobs.filter((j) => !["completed", "failed", "cancelled"].includes(j.status)),
    [jobs],
  );
  const completedJobs = useMemo(() => jobs.filter((j) => j.status === "completed"), [jobs]);
  const failedJobs = useMemo(
    () => jobs.filter((j) => j.status === "failed" || j.status === "cancelled"),
    [jobs],
  );

  const [tab, setTab] = useState<"running" | "completed" | "failed">(() =>
    runningJobs.length > 0 ? "running" : completedJobs.length > 0 ? "completed" : "running",
  );
  const [query, setQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [previewVideo, setPreviewVideo] = useState<MVJob | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const activeList = useMemo(() => {
    const base = tab === "running" ? runningJobs : tab === "completed" ? completedJobs : failedJobs;
    const q = query.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (j) =>
        j.title.toLowerCase().includes(q) ||
        (j.model_name || "").toLowerCase().includes(q) ||
        (j.current_message || "").toLowerCase().includes(q),
    );
  }, [tab, runningJobs, completedJobs, failedJobs, query]);

  const handleRetry = async (job: MVJob) => {
    setBusyId(job.id);
    try {
      await api.retryJob(job.id);
      await onRefreshJobs();
      setTab("running");
      notify(`《${job.title}》已重新加入后台任务队列`, "success");
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleCancel = async (job: MVJob) => {
    setBusyId(job.id);
    try {
      await api.cancelJob(job.id);
      await onRefreshJobs();
      notify(`已取消《${job.title}》`, "info");
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDeleteId) return;
    const id = pendingDeleteId;
    setPendingDeleteId(null);
    await api.deleteJob(id);
    await onRefreshJobs();
    notify("已移除该任务记录", "info");
  };

  return (
    <div className="space-y-4 seed-step-in">
      <ConfirmDialog
        open={Boolean(pendingDeleteId)}
        title="删除这条任务记录？"
        description="删除后无法恢复该任务的日志与记录。"
        confirmLabel="确认删除"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPendingDeleteId(null)}
      />

      <VideoLightboxModal
        job={previewVideo}
        onClose={() => setPreviewVideo(null)}
        onOpenInFactory={onOpenJobInVideo}
      />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-2xl bg-sky-50 border border-sky-100 flex items-center justify-center text-sky-600 shrink-0 shadow-xs">
            <ListChecks className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-slate-900 leading-tight">任务队列</h1>
            <p className="text-[11.5px] text-slate-500 truncate">
              所有渲染任务均在后台队列安全运行，退出或切换页面不会中断，支持一键播放与失败重试
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void onRefreshJobs()}
          className="seed-btn-ghost px-3.5 py-2 rounded-full text-xs font-medium inline-flex items-center gap-1.5 shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5 text-sky-600" />
          刷新状态
        </button>
      </div>

      {/* 3-Card Summary & Tab Switcher */}
      <div className="grid grid-cols-3 gap-3">
        {[
          {
            id: "running" as const,
            label: "正在进行",
            count: runningJobs.length,
            icon: Clock,
            color: "text-sky-600 bg-sky-50 border-sky-200",
            ring: "border-sky-400 bg-sky-50/60 ring-1 ring-sky-200/80",
          },
          {
            id: "completed" as const,
            label: "已完成",
            count: completedJobs.length,
            icon: CheckCircle2,
            color: "text-emerald-600 bg-emerald-50 border-emerald-200",
            ring: "border-emerald-400 bg-emerald-50/50 ring-1 ring-emerald-200/80",
          },
          {
            id: "failed" as const,
            label: "失败可重试",
            count: failedJobs.length,
            icon: XCircle,
            color: "text-rose-500 bg-rose-50 border-rose-200",
            ring: "border-rose-400 bg-rose-50/50 ring-1 ring-rose-200/80",
          },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`rounded-2xl p-4 text-left transition-all border ${
                active ? `${item.ring} shadow-seed-sm` : "bg-white border-slate-200/80 hover:border-sky-200"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600 truncate">{item.label}</span>
                <span className={`w-7 h-7 rounded-xl border flex items-center justify-center shrink-0 ${item.color}`}>
                  <Icon className="w-3.5 h-3.5" />
                </span>
              </div>
              <div className="text-2xl font-semibold text-slate-900 mt-2 font-mono">{item.count}</div>
            </button>
          );
        })}
      </div>

      {/* Task List Panel with Search & Zero-Overflow Cards */}
      <div className="seed-panel rounded-2xl p-4 space-y-3 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <span className="text-xs font-semibold text-slate-700">
            {tab === "running" ? "正在进行的任务" : tab === "completed" ? "已完成的视频任务" : "失败或已取消的任务"} ({activeList.length})
          </span>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索任务名称或模型..."
              className="seed-input w-full rounded-full pl-8 pr-3 py-1.5 text-xs"
            />
          </div>
        </div>

        {activeList.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <Film className="w-7 h-7 text-slate-300 mx-auto" />
            <div className="text-xs font-medium text-slate-500">
              {query
                ? "没有匹配的任务记录"
                : tab === "running"
                  ? "当前没有正在进行的生成任务"
                  : tab === "completed"
                    ? "还没有已完成的视频作品"
                    : "当前没有失败任务"}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {activeList.map((job) => {
              const isBusy = busyId === job.id;
              const stageText = STAGE_LABEL_ZH[job.status] || job.status;
              const expanded = expandedId === job.id;
              const detailText =
                job.status === "failed" && job.error_message ? job.error_message : job.current_message;

              return (
                <div
                  key={job.id}
                  className="seed-card rounded-2xl p-4 space-y-2.5"
                >
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span
                          title={job.title}
                          className="text-sm font-semibold text-slate-900 truncate max-w-full sm:max-w-[340px]"
                        >
                          {job.title}
                        </span>
                        <span
                          className={`text-[10.5px] font-medium px-2.5 py-0.5 rounded-full shrink-0 border ${
                            job.status === "completed"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : job.status === "failed" || job.status === "cancelled"
                                ? "bg-rose-50 text-rose-600 border-rose-200"
                                : "bg-sky-50 text-sky-700 border-sky-200"
                          }`}
                        >
                          {stageText}
                        </span>
                        <span className="text-[10.5px] font-mono text-slate-400 truncate">
                          {job.style_snapshot?.aspect_ratio || "16:9"} ·{" "}
                          {job.style_snapshot?.render_mode === "pure_code" ? "纯代码" : "混合"} ·{" "}
                          {job.model_name || "默认模型"}
                        </span>
                      </div>

                      <div className="flex items-start gap-2 min-w-0">
                        <p
                          className={`text-xs flex-1 min-w-0 break-words ${
                            job.status === "failed" ? "text-rose-600" : "text-slate-500"
                          } ${expanded ? "whitespace-pre-wrap" : "line-clamp-1"}`}
                        >
                          {detailText}
                        </p>
                        {detailText && detailText.length > 60 ? (
                          <button
                            type="button"
                            onClick={() => setExpandedId(expanded ? null : job.id)}
                            className="text-[11px] text-sky-600 hover:underline shrink-0 inline-flex items-center gap-0.5"
                          >
                            {expanded ? "收起" : "展开"}
                            {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          </button>
                        ) : null}
                      </div>

                      {tab === "running" ? (
                        <div className="flex items-center gap-2.5 pt-1">
                          <div className="flex-1 h-1.5 rounded-full bg-sky-100 overflow-hidden max-w-md">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-[#0052FF] to-sky-400 seed-progress-beam transition-all duration-500"
                              style={{ width: `${Math.max(6, job.stage_progress)}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-mono font-semibold text-sky-600">{job.stage_progress}%</span>
                        </div>
                      ) : null}
                    </div>

                    {/* Action Buttons */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {tab === "running" ? (
                        <>
                          <button
                            type="button"
                            onClick={() => onOpenJobInVideo(job.id)}
                            className="seed-btn-soft px-3.5 py-1.5 rounded-full text-xs font-semibold"
                          >
                            实时进度
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleCancel(job)}
                            className="px-3 py-1.5 rounded-full text-xs font-medium bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 inline-flex items-center gap-1 transition"
                          >
                            <Square className="w-3 h-3" />
                            取消
                          </button>
                        </>
                      ) : null}

                      {tab === "completed" ? (
                        <>
                          {job.output_video_url ? (
                            <button
                              type="button"
                              onClick={() => setPreviewVideo(job)}
                              className="seed-btn px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <Play className="w-3 h-3" />
                              播放成片
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => onOpenJobInVideo(job.id)}
                            className="seed-btn-ghost px-3 py-1.5 rounded-full text-xs font-medium"
                          >
                            分镜与代码
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRetry(job)}
                            className="seed-btn-ghost px-3 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1"
                          >
                            <RotateCcw className="w-3 h-3" />
                            重做
                          </button>
                        </>
                      ) : null}

                      {tab === "failed" ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRetry(job)}
                          className="seed-btn px-4 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                          立即重试
                        </button>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => setPendingDeleteId(job.id)}
                        className="p-1.5 rounded-full text-slate-400 hover:text-rose-500 hover:bg-rose-50 transition"
                        title="删除记录"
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
    </div>
  );
};
