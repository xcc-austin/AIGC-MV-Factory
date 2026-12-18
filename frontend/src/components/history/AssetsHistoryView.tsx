import React, { useMemo, useState } from "react";
import {
  ArrowRight,
  Clock,
  Copy,
  Download,
  Eye,
  Film,
  FolderClock,
  Image as ImageIcon,
  Layers,
  Loader2,
  MessageSquare,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ImageLightboxModal, VideoLightboxModal } from "@/components/common/MediaLightbox";
import { useToast } from "@/components/common/ToastProvider";
import { api, mediaUrl } from "@/lib/api";
import type { AgentSession, GeneratedImage, MVJob } from "@/lib/types";

interface Props {
  sessions: AgentSession[];
  jobs: MVJob[];
  images: GeneratedImage[];
  onRefreshAll: () => Promise<void>;
  onSelectSession: (id: string) => void;
  onDeleteSession: (id: string) => Promise<void>;
  onOpenJobInFactory: (jobId: string) => void;
  onSendImageToCanvas?: (img: GeneratedImage) => void;
  onStartNewChat: () => void;
}

type CategoryTab = "videos" | "images" | "sessions";

const JOB_STATUS_ZH: Record<string, { label: string; tone: string }> = {
  queued: { label: "排队中", tone: "bg-sky-50 text-sky-700 border-sky-200" },
  analyzing_audio: { label: "声学分析", tone: "bg-sky-50 text-sky-700 border-sky-200" },
  directing: { label: "导演分镜", tone: "bg-sky-50 text-sky-700 border-sky-200" },
  planning_storyboard: { label: "导演分镜", tone: "bg-sky-50 text-sky-700 border-sky-200" },
  generating_images: { label: "生图中", tone: "bg-sky-50 text-sky-700 border-sky-200" },
  generating_assets: { label: "生图中", tone: "bg-sky-50 text-sky-700 border-sky-200" },
  coding_scenes: { label: "代码生成", tone: "bg-sky-50 text-sky-700 border-sky-200" },
  writing_code: { label: "代码生成", tone: "bg-sky-50 text-sky-700 border-sky-200" },
  qa_verifying: { label: "审片校验", tone: "bg-sky-50 text-sky-700 border-sky-200" },
  rendering: { label: "实时渲染", tone: "bg-sky-50 text-sky-700 border-sky-200" },
  completed: { label: "已完成", tone: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  failed: { label: "执行失败", tone: "bg-rose-50 text-rose-600 border-rose-200" },
  cancelled: { label: "已取消", tone: "bg-slate-100 text-slate-500 border-slate-200" },
};

const formatDateShort = (iso?: string) => {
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

export const AssetsHistoryView: React.FC<Props> = ({
  sessions,
  jobs,
  images,
  onRefreshAll,
  onSelectSession,
  onDeleteSession,
  onOpenJobInFactory,
  onSendImageToCanvas,
  onStartNewChat,
}) => {
  const { notify } = useToast();
  const [category, setCategory] = useState<CategoryTab>(() =>
    jobs.length > 0 ? "videos" : images.length > 0 ? "images" : "sessions",
  );
  const [query, setQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [previewImage, setPreviewImage] = useState<GeneratedImage | null>(null);
  const [previewVideo, setPreviewVideo] = useState<MVJob | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ kind: "session" | "job"; id: string; title: string } | null>(
    null,
  );
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const q = query.trim().toLowerCase();

  const filteredSessions = useMemo(() => {
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.messages.some((m) => m.content.toLowerCase().includes(q)),
    );
  }, [sessions, q]);

  const filteredJobs = useMemo(() => {
    if (!q) return jobs;
    return jobs.filter(
      (j) =>
        j.title.toLowerCase().includes(q) ||
        (j.model_name || "").toLowerCase().includes(q) ||
        (j.style_snapshot?.visual_prompt || "").toLowerCase().includes(q),
    );
  }, [jobs, q]);

  const filteredImages = useMemo(() => {
    if (!q) return images;
    return images.filter(
      (img) =>
        img.prompt.toLowerCase().includes(q) ||
        img.model.toLowerCase().includes(q),
    );
  }, [images, q]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshAll();
      notify("已刷新全部历史作品与对话记录", "success");
    } finally {
      setRefreshing(false);
    }
  };

  const handleRetryJob = async (job: MVJob) => {
    setRetryingId(job.id);
    try {
      await api.retryJob(job.id);
      await onRefreshAll();
      notify(`《${job.title}》已重新加入后台渲染队列`, "success");
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setRetryingId(null);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    const item = pendingDelete;
    setPendingDelete(null);
    if (item.kind === "session") {
      await onDeleteSession(item.id);
    } else {
      await api.deleteJob(item.id);
      await onRefreshAll();
      notify("已删除该视频记录", "info");
    }
  };

  return (
    <div className="space-y-4 seed-step-in">
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={`删除「${pendingDelete?.title}」？`}
        description="删除后无法恢复该条历史记录。"
        confirmLabel="确认删除"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />

      <ImageLightboxModal
        image={previewImage}
        onClose={() => setPreviewImage(null)}
        onSendToCanvas={onSendImageToCanvas}
      />

      <VideoLightboxModal
        job={previewVideo}
        onClose={() => setPreviewVideo(null)}
        onOpenInFactory={onOpenJobInFactory}
      />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-2xl bg-sky-50 border border-sky-100 flex items-center justify-center text-sky-600 shrink-0 shadow-xs">
            <FolderClock className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-slate-900 leading-tight">历史与作品</h1>
            <p className="text-[11.5px] text-slate-500 truncate">
              按分类清晰管理你的生成视频、视觉图片与历史导演会话
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
            className="seed-btn-ghost px-3.5 py-2 rounded-full text-xs font-medium inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-sky-600 ${refreshing ? "animate-spin" : ""}`} />
            刷新全部
          </button>
          <button
            type="button"
            onClick={onStartNewChat}
            className="seed-btn px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            新建创作
          </button>
        </div>
      </div>

      {/* Pure Category Bar + Live Search */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white/95 border border-slate-200/80 rounded-2xl p-2.5 shadow-xs">
        <div className="seed-segmented text-xs">
          {(
            [
              ["videos", `生成视频 (${jobs.length})`, Film],
              ["images", `视觉图片 (${images.length})`, ImageIcon],
              ["sessions", `历史会话 (${sessions.length})`, MessageSquare],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setCategory(id)}
              className={`px-4 py-1.5 rounded-full inline-flex items-center gap-1.5 font-medium transition ${
                category === id
                  ? "bg-slate-900 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-[200px] max-w-xs">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              category === "videos"
                ? "搜索视频标题或模型..."
                : category === "images"
                  ? "搜索图片提示词或模型..."
                  : "搜索历史会话标题或内容..."
            }
            className="seed-input w-full rounded-full pl-8 pr-3.5 py-1.5 text-xs"
          />
        </div>
      </div>

      {/* CATEGORY 1: GENERATED VIDEOS */}
      {category === "videos" ? (
        filteredJobs.length === 0 ? (
          <div className="seed-panel rounded-2xl p-14 text-center space-y-2.5 bg-white">
            <Film className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="text-xs font-medium text-slate-600">
              {q ? "没有匹配的视频作品" : "暂无生成的视频作品"}
            </div>
            <p className="text-[11px] text-slate-400">
              前往「创作中心」与 AI 导演共创，或在「视频工坊」上传歌曲即可生成你的第一支 MV
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredJobs.map((job) => {
              const st = JOB_STATUS_ZH[job.status] || {
                label: job.status,
                tone: "bg-slate-100 text-slate-600 border-slate-200",
              };
              const running = !["completed", "failed", "cancelled"].includes(job.status);
              const thumb = job.preview_still_urls?.[0]
                ? mediaUrl(job.preview_still_urls[0])
                : job.generated_assets?.[0]?.content_url
                  ? mediaUrl(job.generated_assets[0].content_url)
                  : null;
              const pal = job.style_snapshot?.palette;

              return (
                <div key={job.id} className="group seed-card rounded-2xl overflow-hidden flex flex-col bg-white">
                  <div
                    onClick={() => (job.output_video_url ? setPreviewVideo(job) : onOpenJobInFactory(job.id))}
                    className="relative aspect-[16/10] overflow-hidden cursor-pointer flex items-center justify-center"
                    style={{
                      backgroundColor: pal?.background || "#081226",
                      backgroundImage: thumb
                        ? undefined
                        : `radial-gradient(circle at 25% 30%, ${pal?.primary || "#2563EB"}88 0%, transparent 58%), radial-gradient(circle at 80% 75%, ${pal?.secondary || "#38BDF8"}66 0%, transparent 55%)`,
                    }}
                  >
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={job.title}
                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                      />
                    ) : (
                      <div className="text-center px-4 space-y-1.5">
                        <div className="w-10 h-10 rounded-2xl bg-white/15 backdrop-blur-md border border-white/25 text-white flex items-center justify-center mx-auto">
                          {running ? <Loader2 className="w-5 h-5 animate-spin" /> : <Play className="w-5 h-5 ml-0.5" />}
                        </div>
                        <div className="text-[11px] text-white/80 font-mono">
                          {job.style_snapshot?.render_mode === "pure_code" ? "PURE CODE MV" : "AI CINEMA MV"}
                        </div>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-950/65 via-transparent to-slate-950/15 opacity-80 group-hover:opacity-95 transition" />
                    <span className={`absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full text-[10px] font-medium border backdrop-blur-sm ${st.tone}`}>
                      {running ? `${st.label} · ${job.stage_progress}%` : st.label}
                    </span>
                    <span className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-md bg-slate-950/65 text-white text-[10px] font-mono">
                      {job.style_snapshot?.aspect_ratio || "16:9"} · {job.style_snapshot?.fps || 30}fps
                    </span>
                    {job.output_video_url ? (
                      <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition">
                        <span className="w-11 h-11 rounded-full bg-white/95 text-slate-900 flex items-center justify-center shadow-lg">
                          <Play className="w-5 h-5 ml-0.5" />
                        </span>
                      </div>
                    ) : null}
                  </div>

                  <div className="p-3.5 flex-1 flex flex-col justify-between gap-2.5">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <h3 title={job.title} className="text-[13px] font-semibold text-slate-900 truncate flex-1 min-w-0">
                          {job.title}
                        </h3>
                        <span className="text-[10px] text-slate-400 shrink-0 font-mono">
                          {formatDateShort(job.updated_at)}
                        </span>
                      </div>
                      <p title={job.current_message} className="text-[11.5px] text-slate-500 truncate">
                        {job.status === "failed" && job.error_message ? job.error_message : job.current_message}
                      </p>
                    </div>

                    {running ? (
                      <div className="h-1.5 rounded-full bg-sky-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#0052FF] to-sky-400 seed-progress-beam transition-all"
                          style={{ width: `${Math.max(8, job.stage_progress)}%` }}
                        />
                      </div>
                    ) : null}

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                      <div className="flex items-center gap-1.5">
                        {job.output_video_url ? (
                          <button
                            type="button"
                            onClick={() => setPreviewVideo(job)}
                            className="seed-btn px-3 py-1 rounded-full text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <Play className="w-3 h-3" />
                            播放
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => onOpenJobInFactory(job.id)}
                          className="seed-btn-ghost px-3 py-1 rounded-full text-[11px] font-medium"
                        >
                          分镜与代码
                        </button>
                        {job.status === "failed" ? (
                          <button
                            type="button"
                            disabled={retryingId === job.id}
                            onClick={() => void handleRetryJob(job)}
                            className="seed-btn-soft px-2.5 py-1 rounded-full text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <RotateCcw className="w-3 h-3" />
                            重试
                          </button>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => setPendingDelete({ kind: "job", id: job.id, title: job.title })}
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
        )
      ) : null}

      {/* CATEGORY 2: GENERATED IMAGES */}
      {category === "images" ? (
        filteredImages.length === 0 ? (
          <div className="seed-panel rounded-2xl p-14 text-center space-y-2.5 bg-white">
            <ImageIcon className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="text-xs font-medium text-slate-600">
              {q ? "没有匹配的视觉图片" : "暂无生成的视觉图片"}
            </div>
            <p className="text-[11px] text-slate-400">
              前往「视觉生图」或「创意画布」创作画面，作品将自动同步到这里
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredImages.map((img) => (
              <div key={img.id} className="group seed-card rounded-2xl overflow-hidden flex flex-col bg-white">
                <div
                  onClick={() => setPreviewImage(img)}
                  className="relative aspect-[16/10] bg-slate-100 overflow-hidden cursor-pointer"
                >
                  <img
                    src={mediaUrl(img.content_url)}
                    alt={img.prompt}
                    className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950/60 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />

                  <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[9.5px] font-medium bg-white/92 text-slate-700 shadow-xs">
                    {img.operation === "edit" ? "图生图/融合" : "文生图"}
                  </span>

                  <div className="absolute bottom-2 inset-x-2 flex items-center justify-between gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPreviewImage(img);
                      }}
                      className="px-2.5 py-1 rounded-full bg-white/95 text-slate-800 hover:text-sky-600 text-[10.5px] font-medium inline-flex items-center gap-1 shadow-sm"
                    >
                      <Eye className="w-3 h-3" />
                      大图详情
                    </button>
                    <div className="flex items-center gap-1">
                      {onSendImageToCanvas ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSendImageToCanvas(img);
                          }}
                          className="p-1.5 rounded-full bg-white/95 text-slate-700 hover:text-sky-600 shadow-sm"
                          title="发送到创意画布"
                        >
                          <Layers className="w-3 h-3" />
                        </button>
                      ) : null}
                      <a
                        href={mediaUrl(img.content_url)}
                        download={`sonara-${img.id}.${img.output_format || "png"}`}
                        onClick={(e) => e.stopPropagation()}
                        className="p-1.5 rounded-full bg-white/95 text-slate-700 hover:text-sky-600 shadow-sm"
                        title="下载原图"
                      >
                        <Download className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                </div>

                <div className="p-3 space-y-1.5 min-w-0">
                  <div className="flex items-center justify-between gap-1.5 min-w-0">
                    <p
                      onClick={() => setPreviewImage(img)}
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
                      className="p-1 rounded-md text-slate-400 hover:text-sky-600 hover:bg-sky-50 shrink-0 transition"
                      title="复制提示词"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                    <span className="truncate">{img.model}</span>
                    <span className="shrink-0 ml-2">{img.size}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      ) : null}

      {/* CATEGORY 3: HISTORICAL SESSIONS */}
      {category === "sessions" ? (
        filteredSessions.length === 0 ? (
          <div className="seed-panel rounded-2xl p-14 text-center space-y-2.5 bg-white">
            <MessageSquare className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="text-xs font-medium text-slate-600">
              {q ? "没有匹配的历史会话" : "暂无历史导演对话"}
            </div>
            <p className="text-[11px] text-slate-400">
              点击右上角「新建创作」，即可与 AI 导演多轮共创你的 MV 方案
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredSessions.map((sess) => {
              const lastMsg = sess.messages[sess.messages.length - 1];
              const palette = sess.proposed_plan?.palette;
              const phaseInfo =
                sess.phase === "launched"
                  ? { label: "已投入生成", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" }
                  : sess.phase === "awaiting_confirmation"
                    ? { label: "待确认方案", cls: "bg-amber-50 text-amber-700 border-amber-200" }
                    : { label: "需求对齐中", cls: "bg-sky-50 text-sky-700 border-sky-200" };

              return (
                <div
                  key={sess.id}
                  onClick={() => onSelectSession(sess.id)}
                  className="group seed-card rounded-2xl p-4 cursor-pointer bg-white flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2.5 min-w-0">
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <h3 title={sess.title} className="text-[13.5px] font-semibold text-slate-900 truncate flex-1 min-w-0">
                            {sess.title}
                          </h3>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium border shrink-0 ${phaseInfo.cls}`}>
                            {phaseInfo.label}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-slate-400 font-mono">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {formatDateShort(sess.updated_at)}
                          </span>
                          <span>·</span>
                          <span>{sess.messages.length} 条消息</span>
                          <span>·</span>
                          <span className="truncate max-w-[120px]">{sess.model_name || "Auto"}</span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPendingDelete({ kind: "session", id: sess.id, title: sess.title });
                        }}
                        className="opacity-0 group-hover:opacity-100 p-1 rounded-full text-slate-400 hover:text-rose-500 hover:bg-rose-50 transition shrink-0"
                        title="删除会话"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {lastMsg ? (
                      <div className="rounded-xl bg-slate-50/85 border border-slate-100 px-3 py-2.5">
                        <p className="text-xs text-slate-600 line-clamp-2 break-words leading-5">
                          {lastMsg.content}
                        </p>
                      </div>
                    ) : null}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-slate-100">
                    <div className="flex items-center gap-1">
                      {palette ? (
                        Object.values(palette)
                          .slice(0, 4)
                          .map((hex, i) => (
                            <span
                              key={i}
                              className="w-3.5 h-3.5 rounded-full border border-white ring-1 ring-slate-200"
                              style={{ backgroundColor: String(hex) }}
                            />
                          ))
                      ) : (
                        <span className="text-[11px] text-slate-400">导演共创会话</span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {sess.launched_job_id ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenJobInFactory(sess.launched_job_id!);
                          }}
                          className="seed-btn-ghost px-2.5 py-1 rounded-full text-[11px] font-medium"
                        >
                          关联视频
                        </button>
                      ) : null}
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-sky-600 group-hover:translate-x-0.5 transition-transform">
                        进入会话
                        <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : null}
    </div>
  );
};
