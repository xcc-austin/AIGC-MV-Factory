import React, { useEffect, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Cpu,
  Film,
  FolderClock,
  Image as ImageIcon,
  ListChecks,
  Loader2,
  LogOut,
  MessageSquare,
  Palette,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { BrandMark } from "@/components/common/BrandMark";
import type { AgentSession, MVJob, SystemStatus } from "@/lib/types";

export type StudioTab = "create" | "canvas" | "history" | "factory" | "tasks" | "images" | "styles" | "skills" | "models";

export interface AgentCompletionAlert {
  id: string;
  sessionId: string;
  title: string;
  phase: string;
  preview: string;
  finishedAt: number;
}

interface Props {
  activeTab: StudioTab;
  fullHeight?: boolean;
  wideCanvas?: boolean;
  onSelectTab: (tab: StudioTab) => void;
  sessions: AgentSession[];
  activeSessionId: string | null;
  unreadCompletedIds: Set<string>;
  completedAgentAlerts: AgentCompletionAlert[];
  onDismissAgentAlert: (alertId: string) => void;
  runningJobs: MVJob[];
  onSelectSession: (id: string) => void;
  onNewCreate: () => void;
  onDeleteSession: (id: string) => void;
  onOpenRunningJob: (jobId: string) => void;
  username: string;
  system: SystemStatus | null;
  onLogout: () => void;
  children: React.ReactNode;
}

const PRIMARY_NAV: Array<{
  id: StudioTab;
  label: string;
  badge?: "上新" | "热门";
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "create", label: "创作中心", icon: Sparkles },
  { id: "history", label: "历史作品", icon: FolderClock },
  { id: "factory", label: "视频工坊", badge: "上新", icon: Film },
  { id: "tasks", label: "任务队列", icon: ListChecks },
  { id: "images", label: "视觉生图", badge: "上新", icon: ImageIcon },
  { id: "styles", label: "风格库", icon: Palette },
  { id: "skills", label: "技能库", icon: BookOpen },
  { id: "models", label: "厂商模型", badge: "上新", icon: Cpu },
];

export const StudioShell: React.FC<Props> = ({
  activeTab,
  fullHeight = false,
  wideCanvas = false,
  onSelectTab,
  sessions,
  activeSessionId,
  unreadCompletedIds,
  completedAgentAlerts,
  onDismissAgentAlert,
  runningJobs,
  onSelectSession,
  onNewCreate,
  onDeleteSession,
  onOpenRunningJob,
  username,
  system,
  onLogout,
  children,
}) => {
  const totalModels =
    (system?.model_catalog?.llm_providers?.reduce((a, p) => a + p.models.length, 0) || 0) +
    (system?.model_catalog?.image_models?.length || 0);
  const runningJobCount = runningJobs.length;
  const primaryRunning = runningJobs[0] || null;

  const runningSessions = sessions.filter((s) => s.active_run?.status === "running");
  const backgroundRunningSessions = runningSessions.filter(
    (s) => !(activeTab === "create" && activeSessionId === s.id),
  );
  const primaryRunningSession = backgroundRunningSessions[0] || runningSessions[0] || null;

  // Live 1s ticker so background Agent elapsed times tick smoothly even between 2s backend polls
  const [tickNow, setTickNow] = useState(() => Date.now());
  useEffect(() => {
    if (runningSessions.length === 0) return;
    const timer = window.setInterval(() => setTickNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [runningSessions.length]);

  const formatElapsed = (startedAtIso?: string, fallbackSec?: number) => {
    const parsed = startedAtIso ? Date.parse(startedAtIso) : NaN;
    if (Number.isFinite(parsed)) {
      return `${Math.max(1, Math.floor((tickNow - parsed) / 1000))}s`;
    }
    return `${Math.max(1, Math.round(fallbackSec || 0))}s`;
  };

  return (
    /* True App-Shell: Sidebar stays 100% locked full-height, only the main workspace scrolls */
    <div className="h-screen w-screen overflow-hidden flex dreamina-canvas text-slate-900">
      {/* Slim Pure-White Seedance-Style Left Sidebar */}
      <aside className="w-[214px] h-full shrink-0 bg-white border-r border-slate-100/90 flex flex-col justify-between py-3 px-2.5 z-30 shadow-[1px_0_14px_rgba(15,23,42,0.025)]">
        <div className="flex-1 min-h-0 flex flex-col gap-3.5 overflow-hidden">
          {/* Unified Single-Word Sonara Brand Header */}
          <button
            onClick={onNewCreate}
            className="w-full flex items-center px-2 py-1.5 group text-left shrink-0 transition-transform active:scale-[0.98]"
          >
            <BrandMark size="md" />
          </button>

          {/* Compact Nav Menu */}
          <nav className="space-y-0.5 shrink-0">
            {PRIMARY_NAV.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => (item.id === "create" ? onNewCreate() : onSelectTab(item.id))}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-[12.5px] transition-all ${
                    active
                      ? "bg-slate-900 text-white font-medium shadow-[0_6px_16px_-8px_rgba(15,23,42,0.45)]"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-50 font-medium"
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0 truncate">
                    <Icon className={`w-4 h-4 shrink-0 ${active ? "text-sky-300" : "text-slate-500"}`} />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.id === "create" && runningSessions.length > 0 ? (
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-sky-500 text-white leading-none inline-flex items-center gap-1">
                      <Loader2 className="w-2.5 h-2.5 animate-spin" />
                      {runningSessions.length}
                    </span>
                  ) : item.id === "create" && unreadCompletedIds.size > 0 ? (
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-emerald-500 text-white leading-none">
                      {unreadCompletedIds.size}
                    </span>
                  ) : item.id === "tasks" && runningJobCount > 0 ? (
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-sky-500 text-white leading-none animate-pulse">
                      {runningJobCount}
                    </span>
                  ) : item.badge ? (
                    <span
                      className={`text-[9.5px] font-medium px-1.5 py-0.5 rounded-md leading-none shrink-0 ${
                        active
                          ? "bg-white/15 text-sky-200"
                          : item.badge === "热门"
                            ? "bg-orange-50 text-orange-500"
                            : "bg-sky-50 text-sky-600"
                      }`}
                    >
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          {/* Recent Conversations */}
          <div className="pt-3 border-t border-slate-100 flex-1 min-h-0 flex flex-col gap-1.5">
            <div className="px-2.5 flex items-center justify-between shrink-0">
              <span className="text-[11px] font-medium text-slate-400 inline-flex items-center gap-1.5">
                <span>最近导演对话</span>
                {runningSessions.length > 0 ? (
                  <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-pulse" />
                ) : null}
              </span>
              {sessions.length > 0 ? (
                <button
                  type="button"
                  onClick={() => onSelectTab("history")}
                  className="text-[10.5px] text-sky-600 hover:text-sky-700 font-medium"
                >
                  全部 →
                </button>
              ) : null}
            </div>
            {sessions.length === 0 ? (
              <div className="px-2.5 py-1 text-[11px] text-slate-400">
                开始对话以对齐 MV 方案
              </div>
            ) : (
              <div className="space-y-0.5 flex-1 overflow-y-auto pr-0.5">
                {sessions.slice(0, 12).map((sess) => {
                  const isCurrent = activeTab === "create" && activeSessionId === sess.id;
                  const isRunning = sess.active_run?.status === "running";
                  const isUnread = unreadCompletedIds.has(sess.id);
                  const dotCls =
                    sess.phase === "launched"
                      ? "bg-emerald-500"
                      : sess.phase === "awaiting_confirmation"
                        ? "bg-amber-400"
                        : "bg-sky-400";
                  return (
                    <div
                      key={sess.id}
                      title={
                        isRunning
                          ? `${sess.title}（后台思考中 · ${formatElapsed(sess.active_run?.started_at, sess.active_run?.elapsed_sec)}）`
                          : sess.title
                      }
                      onClick={() => onSelectSession(sess.id)}
                      className={`group flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg cursor-pointer text-[11.5px] transition ${
                        isCurrent
                          ? "bg-sky-50 text-sky-700 font-medium"
                          : isRunning
                            ? "bg-sky-50/55 text-sky-800 hover:bg-sky-50 font-medium"
                            : isUnread
                              ? "bg-emerald-50/55 text-slate-800 hover:bg-emerald-50 font-medium"
                              : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                      }`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0 flex-1">
                        {isRunning ? (
                          <Loader2 className="w-3 h-3 text-sky-500 animate-spin shrink-0" />
                        ) : isUnread ? (
                          <span className="w-2 h-2 rounded-full bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.7)] shrink-0" />
                        ) : (
                          <>
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotCls}`} />
                            <MessageSquare className="w-3 h-3 shrink-0 opacity-50" />
                          </>
                        )}
                        <span className="truncate">{sess.title}</span>
                      </span>
                      {isRunning ? (
                        <span className="text-[9.5px] font-mono px-1.5 py-0.2 rounded-full bg-sky-500/12 text-sky-700 shrink-0 group-hover:hidden">
                          {formatElapsed(sess.active_run?.started_at, sess.active_run?.elapsed_sec)}
                        </span>
                      ) : isUnread ? (
                        <span className="text-[9.5px] px-1.5 py-0.2 rounded-full bg-emerald-500 text-white shrink-0 group-hover:hidden">
                          完成
                        </span>
                      ) : null}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteSession(sess.id);
                        }}
                        className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-rose-500 transition shrink-0"
                        title="删除会话"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Bottom Compact Model Status Pill */}
        <div className="pt-2.5 border-t border-slate-100 shrink-0">
          <button
            onClick={() => onSelectTab("models")}
            className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl bg-slate-50/90 hover:bg-sky-50/70 border border-slate-200/70 hover:border-sky-200 text-[11px] text-slate-600 transition"
          >
            <span className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.6)]" />
              <span className="font-medium">{totalModels > 0 ? `${totalModels} 个在线模型` : "模型就绪"}</span>
            </span>
            <span className="text-[10px] text-sky-600 font-semibold">切换</span>
          </button>
        </div>
      </aside>

      {/* Right Main Workspace */}
      <div
        className={`relative flex-1 min-w-0 h-full flex flex-col ${
          fullHeight || wideCanvas ? "overflow-hidden" : "overflow-y-auto"
        }`}
      >
        {/* Minimal Floating Top Right Status + User Pill */}
        <header className="h-11 px-5 flex items-center justify-end gap-2 sticky top-0 z-20 pointer-events-none shrink-0">
          <div className="pointer-events-auto flex items-center gap-2">
            {runningSessions.length > 0 && primaryRunningSession ? (
              <button
                type="button"
                onClick={() => onSelectSession(primaryRunningSession.id)}
                className="flex items-center gap-2 pl-2.5 pr-3 py-1 rounded-full bg-white/95 border border-sky-200 shadow-xs text-[11px] text-sky-700 hover:bg-sky-50 transition"
                title="AI 导演正在后台持续思考输出，点击立即切换查看"
              >
                <Loader2 className="w-3 h-3 animate-spin text-sky-500 shrink-0" />
                <span className="max-w-[140px] truncate font-medium">
                  {runningSessions.length > 1
                    ? `${runningSessions.length} 个对话思考中`
                    : primaryRunningSession.title}
                </span>
                <span className="font-mono font-semibold text-sky-600">
                  {formatElapsed(
                    primaryRunningSession.active_run?.started_at,
                    primaryRunningSession.active_run?.elapsed_sec,
                  )}
                </span>
              </button>
            ) : null}

            {primaryRunning ? (
              <button
                type="button"
                onClick={() => onSelectTab("tasks")}
                className="flex items-center gap-2 pl-2.5 pr-3 py-1 rounded-full bg-white/95 border border-sky-200 shadow-xs text-[11px] text-sky-700 hover:bg-sky-50 transition"
                title="后台队列持续渲染中，离开页面不会中断"
              >
                <Loader2 className="w-3 h-3 animate-spin text-sky-500" />
                <span className="max-w-[140px] truncate font-medium">{primaryRunning.title}</span>
                <span className="font-mono font-semibold text-sky-600">{primaryRunning.stage_progress}%</span>
              </button>
            ) : null}

            <div className="flex items-center gap-1.5 pl-1.5 pr-1 py-0.5 rounded-full bg-white/95 border border-slate-200/80 shadow-xs">
              <div className="w-5 h-5 rounded-full bg-gradient-to-tr from-[#0052FF] to-sky-400 text-white flex items-center justify-center text-[10px] font-semibold">
                {username.slice(0, 1).toUpperCase()}
              </div>
              <span className="text-[11.5px] font-medium text-slate-700 pr-1">{username}</span>
              <button
                onClick={onLogout}
                title="退出登录"
                className="p-1 rounded-full text-slate-400 hover:text-rose-500 hover:bg-rose-50 transition"
              >
                <LogOut className="w-3 h-3" />
              </button>
            </div>
          </div>
        </header>

        <main
          className={`flex-1 w-full mx-auto ${
            wideCanvas
              ? "min-h-0 flex flex-col overflow-hidden px-3 pb-3"
              : fullHeight
                ? "px-5 sm:px-8 max-w-[1180px] min-h-0 flex flex-col overflow-hidden pb-2"
                : "px-5 sm:px-8 max-w-[1180px] pb-10"
          }`}
        >
          {children}
        </main>

        {/* Global Floating Bottom-Right Stack: Agent Completion Alerts + Background Running Agents + Background Renders */}
        {(completedAgentAlerts.length > 0 ||
          backgroundRunningSessions.length > 0 ||
          (primaryRunning && activeTab !== "tasks")) ? (
          <div className="fixed bottom-4 right-5 z-40 flex flex-col items-end gap-2.5 pointer-events-none">
            {/* 1. Antigravity / Codex-Style Clickable Completion Notification Cards */}
            {completedAgentAlerts.slice(0, 2).map((alert) => (
              <div
                key={alert.id}
                className="pointer-events-auto seed-pop-in rounded-2xl bg-white/95 backdrop-blur-xl border border-emerald-200/90 shadow-[0_18px_46px_-16px_rgba(16,185,129,0.34)] p-3.5 w-[332px] space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-6 h-6 rounded-xl bg-gradient-to-br from-emerald-500 to-sky-500 text-white flex items-center justify-center shrink-0 shadow-xs">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-emerald-700 leading-tight">
                        AI 导演已完成回复
                      </div>
                      <div className="text-xs font-semibold text-slate-900 truncate mt-0.5">
                        《{alert.title}》
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDismissAgentAlert(alert.id)}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition shrink-0"
                    title="忽略提示"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {alert.preview ? (
                  <p className="text-[11px] text-slate-500 leading-snug line-clamp-2">{alert.preview}</p>
                ) : null}

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-medium">
                    {alert.phase === "awaiting_confirmation" ? "分镜已就绪 · 待确认" : "有新回复"}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onDismissAgentAlert(alert.id);
                      onSelectSession(alert.sessionId);
                    }}
                    className="px-3 py-1 rounded-full bg-slate-900 hover:bg-sky-600 text-white text-[11px] font-medium inline-flex items-center gap-1 transition"
                  >
                    <span>立即查看</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}

            {/* 2. Background Running Agent Live Dock (visible whenever an Agent runs in another conversation/tab!) */}
            {backgroundRunningSessions.length > 0 ? (
              <div className="pointer-events-auto seed-pop-in rounded-2xl bg-white/95 backdrop-blur-xl border border-sky-200/90 shadow-[0_18px_46px_-16px_rgba(2,132,199,0.34)] p-3 w-[320px] space-y-2">
                {(() => {
                  const bg = backgroundRunningSessions[0];
                  const run = bg.active_run;
                  const stepText = run?.active_tool?.label
                    ? run.active_tool.label
                    : run?.text_chars && run.text_chars > 0
                      ? "正在实时流式输出回复..."
                      : run?.reasoning_chars && run.reasoning_chars > 0
                        ? "正在深度推理思考..."
                        : "后台持续执行中，完成后将提醒...";
                  return (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Loader2 className="w-3.5 h-3.5 text-sky-500 animate-spin shrink-0" />
                          <span className="text-xs font-semibold text-slate-900 truncate">
                            {bg.title}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono font-semibold text-sky-600 shrink-0">
                          {formatElapsed(run?.started_at, run?.elapsed_sec)}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-sky-100 overflow-hidden">
                        <div className="h-full w-2/3 rounded-full bg-gradient-to-r from-[#0052FF] via-sky-400 to-cyan-300 seed-progress-beam" />
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[10.5px] text-slate-500">
                        <span className="truncate">{stepText}</span>
                        <div className="flex items-center gap-2 shrink-0">
                          {backgroundRunningSessions.length > 1 ? (
                            <span className="text-[10px] font-mono text-sky-600">
                              +{backgroundRunningSessions.length - 1} 并行
                            </span>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => onSelectSession(bg.id)}
                            className="text-sky-600 hover:underline font-semibold inline-flex items-center gap-0.5"
                          >
                            <span>切回查看</span>
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>
            ) : null}

            {/* 3. Global Non-Destructive Background Video Render Floating Dock */}
            {primaryRunning && activeTab !== "tasks" ? (
              <div className="pointer-events-auto seed-pop-in">
                <div className="rounded-2xl bg-white/95 backdrop-blur-xl border border-sky-200/90 shadow-[0_18px_46px_-16px_rgba(2,132,199,0.34)] p-3 w-[320px] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2 h-2 rounded-full bg-sky-500 animate-pulse shrink-0" />
                      <span className="text-xs font-semibold text-slate-900 truncate">{primaryRunning.title}</span>
                    </div>
                    <span className="text-[11px] font-mono font-semibold text-sky-600 shrink-0">
                      {primaryRunning.stage_progress}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-sky-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#0052FF] to-sky-400 seed-progress-beam transition-all duration-500"
                      style={{ width: `${Math.max(8, primaryRunning.stage_progress)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[10.5px] text-slate-500">
                    <span className="truncate">{primaryRunning.current_message || "后台队列持续渲染中..."}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenRunningJob(primaryRunning.id)}
                        className="text-sky-600 hover:underline font-semibold"
                      >
                        实时查看
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectTab("tasks")}
                        className="text-slate-500 hover:text-slate-800"
                      >
                        队列
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
};
