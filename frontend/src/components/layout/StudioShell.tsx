import React from "react";
import {
  BookOpen,
  Cpu,
  Film,
  FolderClock,
  Image as ImageIcon,
  Layers,
  ListChecks,
  Loader2,
  LogOut,
  MessageSquare,
  Palette,
  Sparkles,
  Trash2,
} from "lucide-react";
import { BrandMark } from "@/components/common/BrandMark";
import type { AgentSession, MVJob, SystemStatus } from "@/lib/types";

export type StudioTab = "create" | "canvas" | "history" | "factory" | "tasks" | "images" | "styles" | "skills" | "models";

interface Props {
  activeTab: StudioTab;
  fullHeight?: boolean;
  wideCanvas?: boolean;
  onSelectTab: (tab: StudioTab) => void;
  sessions: AgentSession[];
  activeSessionId: string | null;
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
  { id: "models", label: "模型中心", icon: Cpu },
];

export const StudioShell: React.FC<Props> = ({
  activeTab,
  fullHeight = false,
  wideCanvas = false,
  onSelectTab,
  sessions,
  activeSessionId,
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
                  {item.id === "tasks" && runningJobCount > 0 ? (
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
              <span className="text-[11px] font-medium text-slate-400">最近导演对话</span>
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
                  const dotCls =
                    sess.phase === "launched"
                      ? "bg-emerald-500"
                      : sess.phase === "awaiting_confirmation"
                        ? "bg-amber-400"
                        : "bg-sky-400";
                  return (
                    <div
                      key={sess.id}
                      title={sess.title}
                      onClick={() => onSelectSession(sess.id)}
                      className={`group flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg cursor-pointer text-[11.5px] transition ${
                        isCurrent
                          ? "bg-sky-50 text-sky-700 font-medium"
                          : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                      }`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0 flex-1">
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotCls}`} />
                        <MessageSquare className="w-3 h-3 shrink-0 opacity-50" />
                        <span className="truncate">{sess.title}</span>
                      </span>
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
        {/* Minimal Floating Top Right User Pill */}
        <header className="h-11 px-5 flex items-center justify-end gap-2 sticky top-0 z-20 pointer-events-none shrink-0">
          <div className="pointer-events-auto flex items-center gap-2">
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

        {/* Global Non-Destructive Background Render Floating Dock (visible when user navigates away while a job renders!) */}
        {primaryRunning && activeTab !== "tasks" ? (
          <div className="fixed bottom-4 right-5 z-40 seed-pop-in">
            <div className="rounded-2xl bg-white/95 backdrop-blur-xl border border-sky-200/90 shadow-[0_18px_46px_-16px_rgba(2,132,199,0.34)] p-3 w-[310px] space-y-2">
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
    </div>
  );
};
