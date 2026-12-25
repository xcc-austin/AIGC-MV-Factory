import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  Film,
  History,
  Image as ImageIcon,
  Layers,
  Loader2,
  MessageSquare,
  Minimize2,
  Music2,
  Palette,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { ChatMarkdown } from "@/components/common/ChatMarkdown";
import { ModelPickerPopover } from "@/components/common/ModelPickerPopover";
import { useToast } from "@/components/common/ToastProvider";
import type { StudioTab } from "@/components/layout/StudioShell";
import { api } from "@/lib/api";
import type {
  AgentSession,
  AgentSkill,
  AgentToolTrace,
  AudioPreviewMeta,
  ModelCatalog,
  MVJob,
  ReasoningEffort,
  UploadReference,
} from "@/lib/types";
import { validateAudioFile } from "@/lib/validation";
import { AgentRequirementsStrip, AgentThinkingChain, AgentThinkingTimeline } from "./AgentThinkingTrace";
import { AskQuestionCard } from "./AskQuestionCard";
import { LiveRenderProgressCard } from "./LiveRenderProgressCard";

interface Props {
  skills: AgentSkill[];
  modelCatalog: ModelCatalog | null;
  sessions: AgentSession[];
  activeSession: AgentSession | null;
  unreadCompletedIds?: Set<string>;
  jobs: MVJob[];
  onCatalogSynced: (catalog: ModelCatalog) => void;
  onSelectSession: (id: string) => void;
  onSessionUpdated: (session: AgentSession) => void;
  onJobLaunched: (job: MVJob) => void;
  onResetSession: () => void;
  onNavigateTab: (tab: StudioTab) => void;
}

export const DreaminaCreateHub: React.FC<Props> = ({
  skills,
  modelCatalog,
  sessions,
  activeSession,
  unreadCompletedIds,
  jobs,
  onCatalogSynced,
  onSelectSession,
  onSessionUpdated,
  onJobLaunched,
  onResetSession,
  onNavigateTab,
}) => {
  const { notify } = useToast();
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const [prompt, setPrompt] = useState("");
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashQuery, setSlashQuery] = useState("");
  const [highlightIdx, setHighlightIdx] = useState(0);

  const [autoOpen, setAutoOpen] = useState(false);
  const [aspectRatio, setAspectRatio] = useState<"16:9" | "9:16" | "1:1">("16:9");
  const [renderMode, setRenderMode] = useState<"hybrid_image" | "pure_code">("hybrid_image");
  const [lyricsText, setLyricsText] = useState("");

  const [uploadedAudio, setUploadedAudio] = useState<UploadReference | null>(null);
  const [audioMeta, setAudioMeta] = useState<AudioPreviewMeta | null>(null);
  const [uploadingAudio, setUploadingAudio] = useState(false);

  const [providerName, setProviderName] = useState(modelCatalog?.default_provider || "openai");
  const [modelName, setModelName] = useState(modelCatalog?.default_model || "gpt-6.3-astra");
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>("high");
  const [imageModel, setImageModel] = useState(modelCatalog?.default_image_model || "gpt-image-2.6");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyQuery, setHistoryQuery] = useState("");
  const historyRef = useRef<HTMLDivElement | null>(null);

  const streamAbortRef = useRef<AbortController | null>(null);
  const streamTokenRef = useRef(0);
  const attachedRunIdRef = useRef<string | null>(null);
  const prevViewedSessionIdRef = useRef<string | null>(activeSession?.id ?? null);

  const [streamingSessionId, setStreamingSessionId] = useState<string | null>(null);
  const [liveStartedAtIso, setLiveStartedAtIso] = useState<string | null>(null);
  const [optimisticUserMsg, setOptimisticUserMsg] = useState<string | null>(null);
  const [liveReasoning, setLiveReasoning] = useState("");
  const [liveText, setLiveText] = useState("");
  const [activeTool, setActiveTool] = useState<{ tool: string; label: string } | null>(null);
  const [liveToolTraces, setLiveToolTraces] = useState<AgentToolTrace[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [memoryFacts, setMemoryFacts] = useState<string[]>([]);
  const [loadingMemory, setLoadingMemory] = useState(false);
  const contextRef = useRef<HTMLDivElement | null>(null);
  const [launchedJob, setLaunchedJob] = useState<MVJob | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const isCurrentSessionStreaming = Boolean(
    streamingSessionId === "__pending_new__"
      ? !activeSession
      : streamingSessionId
        ? activeSession?.id === streamingSessionId
        : activeSession?.active_run?.status === "running",
  );

  const clearLiveBuffers = () => {
    setLiveReasoning("");
    setLiveText("");
    setActiveTool(null);
    setLiveToolTraces([]);
    setLiveStartedAtIso(null);
  };

  const detachLocalStream = () => {
    streamTokenRef.current += 1;
    if (streamAbortRef.current) {
      streamAbortRef.current.abort();
      streamAbortRef.current = null;
    }
    attachedRunIdRef.current = null;
    setStreamingSessionId(null);
    setOptimisticUserMsg(null);
    clearLiveBuffers();
  };

  // On component unmount (e.g. navigating to another tab), disconnect ONLY local SSE reader;
  // the backend Agent thread keeps running uninterrupted!
  useEffect(() => {
    return () => {
      streamTokenRef.current += 1;
      streamAbortRef.current?.abort();
      streamAbortRef.current = null;
    };
  }, []);

  // Automatically detach previous session's SSE reader when switching sessions, and seamlessly
  // re-attach + replay buffered SSE events if the newly viewed session has an active background run!
  useEffect(() => {
    const nextSessionId = activeSession?.id ?? null;
    const prevSessionId = prevViewedSessionIdRef.current;

    if (prevSessionId !== nextSessionId) {
      prevViewedSessionIdRef.current = nextSessionId;
      detachLocalStream();
    }

    const activeRun = activeSession?.active_run;
    if (!activeSession || !activeRun || activeRun.status !== "running") {
      return;
    }
    if (attachedRunIdRef.current === activeRun.run_id) {
      return;
    }

    const token = ++streamTokenRef.current;
    const controller = new AbortController();
    streamAbortRef.current = controller;
    attachedRunIdRef.current = activeRun.run_id;
    setStreamingSessionId(activeSession.id);
    setOptimisticUserMsg(null);
    setLiveReasoning("");
    setLiveText("");
    setActiveTool(activeRun.active_tool || null);
    setLiveToolTraces([]);
    setLiveStartedAtIso(activeRun.started_at || new Date().toISOString());

    void api
      .subscribeAgentSessionStream(
        activeSession.id,
        {
          onMeta: (meta) => {
            if (streamTokenRef.current !== token) return;
            if (meta.run_id) attachedRunIdRef.current = meta.run_id;
          },
          onReasoningDelta: (delta) => {
            if (streamTokenRef.current !== token) return;
            setLiveReasoning((prev) => prev + delta);
          },
          onToolStart: (tool) => {
            if (streamTokenRef.current !== token) return;
            setActiveTool(tool);
          },
          onToolEnd: (trace) => {
            if (streamTokenRef.current !== token) return;
            setActiveTool(null);
            setLiveToolTraces((prev) => [...prev, trace]);
          },
          onTextDelta: (delta) => {
            if (streamTokenRef.current !== token) return;
            setActiveTool(null);
            setLiveText((prev) => prev + delta);
          },
          onTextReset: () => {
            if (streamTokenRef.current !== token) return;
            setLiveText("");
          },
          onDone: (finalSess) => {
            if (streamTokenRef.current !== token) return;
            onSessionUpdated(finalSess);
          },
        },
        controller.signal,
      )
      .then((finalSess) => {
        if (streamTokenRef.current !== token) return;
        if (!finalSess) {
          void api
            .getAgentSession(activeSession.id)
            .then((fresh) => {
              if (streamTokenRef.current === token) onSessionUpdated(fresh);
            })
            .catch(() => {});
        }
      })
      .catch((err: unknown) => {
        if (streamTokenRef.current !== token) return;
        const isAbort = err instanceof Error && err.name === "AbortError";
        if (!isAbort) {
          notify((err as Error).message, "error");
          void api
            .getAgentSession(activeSession.id)
            .then((fresh) => {
              if (streamTokenRef.current === token) onSessionUpdated(fresh);
            })
            .catch(() => {});
        }
      })
      .finally(() => {
        if (streamTokenRef.current !== token) return;
        streamAbortRef.current = null;
        attachedRunIdRef.current = null;
        setStreamingSessionId(null);
        clearLiveBuffers();
      });
  }, [activeSession?.id, activeSession?.active_run?.run_id, activeSession?.active_run?.status]);

  useEffect(() => {
    if (activeSession) {
      const visibleNames = new Set(skills.map((s) => s.name));
      setSelectedSkills((activeSession.selected_skills || []).filter((n) => visibleNames.has(n)));
      if (activeSession.model_name) setModelName(activeSession.model_name);
      if (activeSession.provider_name) setProviderName(activeSession.provider_name);
    }
  }, [activeSession, skills]);

  useEffect(() => {
    if (modelCatalog) {
      if (!modelName) setModelName(modelCatalog.default_model);
      if (!imageModel) setImageModel(modelCatalog.default_image_model);
    }
  }, [modelCatalog, modelName, imageModel]);

  useEffect(() => {
    if (activeSession?.launched_job_id) {
      const match = jobs.find((j) => j.id === activeSession.launched_job_id) || null;
      setLaunchedJob(match);
    } else {
      setLaunchedJob(null);
    }
  }, [activeSession, jobs]);

  // Live SSE + real-time polling for launched job inside the conversation (never cancels on exit!)
  useEffect(() => {
    const jobId = activeSession?.launched_job_id;
    if (!jobId) return;
    let closed = false;
    const fetchFresh = () => {
      void api
        .getJob(jobId)
        .then((fresh) => {
          if (!closed) setLaunchedJob(fresh);
        })
        .catch(() => {});
    };
    fetchFresh();
    const timer = window.setInterval(fetchFresh, 2500);
    const es = new EventSource(`/api/backend/jobs/${jobId}/stream`, { withCredentials: true });
    es.onmessage = (evt) => {
      if (closed) return;
      try {
        const data = JSON.parse(evt.data);
        setLaunchedJob((prev) =>
          prev
            ? {
                ...prev,
                status: data.status ?? prev.status,
                stage_progress: data.stage_progress ?? prev.stage_progress,
                current_message: data.current_message ?? prev.current_message,
              }
            : prev,
        );
        fetchFresh();
      } catch {
        // ignore heartbeat
      }
    };
    return () => {
      closed = true;
      window.clearInterval(timer);
      es.close();
    };
  }, [activeSession?.launched_job_id]);

  // Smooth auto-scroll inside dedicated scroll pane whenever messages or live SSE tokens arrive
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: liveText || liveReasoning ? "auto" : "smooth", block: "end" });
  }, [
    activeSession?.messages?.length,
    optimisticUserMsg,
    isCurrentSessionStreaming,
    liveText.length,
    liveReasoning.length,
    liveToolTraces.length,
    activeTool?.tool,
    launchedJob?.status,
  ]);

  const enabledSkills = useMemo(() => skills.filter((s) => s.enabled), [skills]);
  const visibleSkillNames = useMemo(() => new Set(skills.map((s) => s.name)), [skills]);
  const featuredSkills = useMemo(() => enabledSkills.slice(0, 5), [enabledSkills]);
  const filteredSlashSkills = useMemo(() => {
    const q = slashQuery.trim().toLowerCase();
    if (!q) return enabledSkills;
    return enabledSkills.filter(
      (s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q),
    );
  }, [enabledSkills, slashQuery]);

  const handleSyncModels = async () => {
    const synced = await api.syncModels();
    onCatalogSynced(synced);
    notify("已同步最新在线中转站模型", "success");
  };

  useEffect(() => {
    if (!historyOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (historyRef.current && !historyRef.current.contains(e.target as Node)) {
        setHistoryOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setHistoryOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [historyOpen]);

  useEffect(() => {
    if (!contextOpen) return;
    setLoadingMemory(true);
    void api
      .getAgentMemory()
      .then((res) => setMemoryFacts(res.facts || []))
      .catch(() => {})
      .finally(() => setLoadingMemory(false));
    const onDocClick = (e: MouseEvent) => {
      if (contextRef.current && !contextRef.current.contains(e.target as Node)) {
        setContextOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [contextOpen]);

  const handleCompactContext = async () => {
    if (!activeSession || compacting) return;
    setCompacting(true);
    try {
      const beforeCompacted = activeSession.context_meta?.compacted_messages || 0;
      const updated = await api.compactAgentSession(activeSession.id);
      onSessionUpdated(updated);
      const afterCompacted = updated.context_meta?.compacted_messages || 0;
      if (afterCompacted > beforeCompacted) {
        notify(`已完成 Codex 上下文压缩：已归档 ${afterCompacted} 条早期消息，保留最近热窗口`, "success");
      } else {
        notify("当前对话已在紧凑热窗口内，无需重复压缩", "info");
      }
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setCompacting(false);
    }
  };

  const handleClearMemory = async () => {
    try {
      await api.clearAgentMemory();
      setMemoryFacts([]);
      if (activeSession) {
        const refreshed = await api.getAgentSession(activeSession.id);
        onSessionUpdated(refreshed);
      }
      notify("已清空跨会话长期记忆", "info");
    } catch (err) {
      notify((err as Error).message, "error");
    }
  };

  const filteredHistorySessions = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => s.title.toLowerCase().includes(q));
  }, [sessions, historyQuery]);

  const renderSessionSwitcher = (align: "right" | "center" = "right") => {
    if (sessions.length === 0) return null;
    const runningCount = sessions.filter((s) => s.active_run?.status === "running").length;
    const unreadCount = unreadCompletedIds ? sessions.filter((s) => unreadCompletedIds.has(s.id)).length : 0;
    return (
      <div ref={historyRef} className="relative">
        <button
          type="button"
          onClick={() => setHistoryOpen((p) => !p)}
          className={`px-3 py-1 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1.5 transition ${
            historyOpen ? "bg-sky-50 text-sky-700 border border-sky-200" : "seed-btn-ghost"
          }`}
        >
          {runningCount > 0 ? (
            <Loader2 className="w-3.5 h-3.5 text-sky-600 animate-spin" />
          ) : (
            <History className="w-3.5 h-3.5 text-sky-600" />
          )}
          <span>历史会话 ({sessions.length})</span>
          {runningCount > 0 ? (
            <span className="text-[9.5px] px-1.5 py-0.2 rounded-full bg-sky-500 text-white font-semibold leading-tight">
              {runningCount} 思考中
            </span>
          ) : unreadCount > 0 ? (
            <span className="text-[9.5px] px-1.5 py-0.2 rounded-full bg-emerald-500 text-white font-semibold leading-tight">
              {unreadCount} 新回复
            </span>
          ) : null}
        </button>

        {historyOpen ? (
          <div
            className={`absolute top-full mt-2 z-50 w-[340px] max-w-[90vw] rounded-2xl bg-white border border-slate-200/90 shadow-[0_24px_60px_-14px_rgba(15,23,42,0.22)] p-2.5 space-y-2 seed-pop-in ${
              align === "center" ? "left-1/2 -translate-x-1/2" : "right-0"
            }`}
          >
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold text-slate-700">快速切换导演会话</span>
              <button
                type="button"
                onClick={() => {
                  setHistoryOpen(false);
                  onNavigateTab("history");
                }}
                className="text-[10.5px] text-sky-600 hover:underline"
              >
                全部作品 →
              </button>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={historyQuery}
                onChange={(e) => setHistoryQuery(e.target.value)}
                placeholder="搜索历史对话..."
                className="seed-input w-full rounded-xl pl-8 pr-3 py-1.5 text-xs"
              />
            </div>

            <div className="max-h-72 overflow-y-auto space-y-1 pr-0.5">
              {filteredHistorySessions.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400">没有匹配的会话</div>
              ) : (
                filteredHistorySessions.map((sess) => {
                  const isCurrent = activeSession?.id === sess.id;
                  const isRunning = sess.active_run?.status === "running";
                  const isUnread = Boolean(unreadCompletedIds?.has(sess.id));
                  const phaseLabel = isRunning
                    ? `思考中 ${Math.max(1, Math.round(sess.active_run?.elapsed_sec || 0))}s`
                    : isUnread
                      ? "新回复"
                      : sess.phase === "launched"
                        ? "已生成"
                        : sess.phase === "awaiting_confirmation"
                          ? "待确认"
                          : "对话中";
                  return (
                    <button
                      key={sess.id}
                      type="button"
                      onClick={() => {
                        onSelectSession(sess.id);
                        setHistoryOpen(false);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl transition flex items-start justify-between gap-2 ${
                        isCurrent
                          ? "bg-sky-50/90 border border-sky-200/80"
                          : isRunning
                            ? "bg-sky-50/40 hover:bg-sky-50/80 border border-sky-100"
                            : "hover:bg-slate-50 border border-transparent"
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {isRunning ? (
                            <Loader2 className="w-3 h-3 text-sky-500 animate-spin shrink-0" />
                          ) : (
                            <MessageSquare className="w-3 h-3 text-sky-500 shrink-0" />
                          )}
                          <span className="text-xs font-medium text-slate-900 truncate">{sess.title}</span>
                        </div>
                        <div className="flex items-center gap-2 text-[10px] text-slate-400 font-mono">
                          {isRunning && sess.active_run?.active_tool?.label ? (
                            <span className="text-sky-600 truncate">{sess.active_run.active_tool.label}</span>
                          ) : (
                            <>
                              <span className="inline-flex items-center gap-0.5">
                                <Clock className="w-2.5 h-2.5" />
                                {sess.messages.length} 条
                              </span>
                              <span className="truncate">{sess.model_name || "Auto"}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <span
                        className={`text-[9.5px] px-1.5 py-0.5 rounded-full shrink-0 font-medium ${
                          isRunning
                            ? "bg-sky-500 text-white"
                            : isUnread
                              ? "bg-emerald-500 text-white"
                              : sess.phase === "launched"
                                ? "bg-emerald-50 text-emerald-700"
                                : sess.phase === "awaiting_confirmation"
                                  ? "bg-amber-50 text-amber-700"
                                  : "bg-sky-50 text-sky-700"
                        }`}
                      >
                        {phaseLabel}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  const toggleSkill = (name: string) => {
    setSelectedSkills((prev) =>
      prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name],
    );
  };

  const handleTextChange = (nextVal: string) => {
    setPrompt(nextVal);
    const cursor = inputRef.current?.selectionStart ?? nextVal.length;
    const before = nextVal.slice(0, cursor);
    const match = before.match(/(?:^|\s)\/([a-zA-Z0-9_\-]*)$/);
    if (match) {
      setSlashOpen(true);
      setSlashQuery(match[1]);
      setHighlightIdx(0);
    } else {
      setSlashOpen(false);
      setSlashQuery("");
    }
  };

  const applySlashSkill = (skill: AgentSkill) => {
    if (!selectedSkills.includes(skill.name)) {
      setSelectedSkills((prev) => [...prev, skill.name]);
    }
    const cursor = inputRef.current?.selectionStart ?? prompt.length;
    const before = prompt.slice(0, cursor);
    const after = prompt.slice(cursor);
    const cleanedBefore = before.replace(/(?:^|\s)\/[a-zA-Z0-9_\-]*$/, (m) => (m.startsWith(" ") ? " " : ""));
    setPrompt((cleanedBefore + after).trimStart());
    setSlashOpen(false);
    setSlashQuery("");
    inputRef.current?.focus();
  };

  const handleAudioUpload = async (file: File) => {
    const err = validateAudioFile(file);
    if (err) {
      notify(err, "error");
      return;
    }
    setUploadingAudio(true);
    try {
      const ref = await api.uploadFile(file);
      setUploadedAudio(ref);
      try {
        const meta = await api.getAudioMeta(ref.id);
        setAudioMeta(meta);
        notify(`已上传音频 · ${meta.duration_sec}s · ${Math.round(meta.bpm)} BPM`, "success");
      } catch {
        setAudioMeta(null);
        notify(`已上传音频 ${ref.filename}`, "success");
      }
    } catch (e) {
      notify((e as Error).message, "error");
    } finally {
      setUploadingAudio(false);
    }
  };

  const sendMessage = async (overrideText?: string) => {
    const text = (overrideText ?? prompt).trim();
    if (!text) return;

    // Built-in Codex /compact command shortcut
    if (text.toLowerCase() === "/compact") {
      if (!activeSession) {
        notify("开始对话后可使用 /compact 压缩上下文", "info");
        return;
      }
      setSlashOpen(false);
      if (!overrideText) setPrompt("");
      await handleCompactContext();
      return;
    }

    // Prevent accidentally submitting an incomplete unknown slash token like "/ge"
    if (!overrideText && /^\/[a-zA-Z0-9_\-]{1,20}$/.test(text) && !enabledSkills.some((s) => `/${s.name}` === text)) {
      notify(`未找到技能 "${text}"，请在弹出菜单中选择或按 Esc 关闭`, "info");
      return;
    }

    if (isCurrentSessionStreaming) {
      notify("当前会话正在后台思考中，你可以先切换其他会话或新建对话继续创作", "info");
      return;
    }

    const token = ++streamTokenRef.current;
    streamAbortRef.current?.abort();
    const controller = new AbortController();
    streamAbortRef.current = controller;

    setStreamingSessionId(activeSession ? activeSession.id : "__pending_new__");
    setSlashOpen(false);
    setOptimisticUserMsg(text);
    setLiveReasoning("");
    setLiveText("");
    setActiveTool(null);
    setLiveToolTraces([]);
    setLiveStartedAtIso(new Date().toISOString());
    if (!overrideText) setPrompt("");

    const streamHandlers = {
      onMeta: (meta: { session_id: string; run_id?: string; model_name?: string }) => {
        if (streamTokenRef.current !== token) return;
        if (meta.run_id) attachedRunIdRef.current = meta.run_id;
        if (meta.session_id) setStreamingSessionId(meta.session_id);
      },
      onSession: (sess: AgentSession) => {
        if (streamTokenRef.current !== token) return;
        if (sess.active_run?.run_id) attachedRunIdRef.current = sess.active_run.run_id;
        setStreamingSessionId(sess.id);
        setLiveStartedAtIso(sess.active_run?.started_at || new Date().toISOString());
        setOptimisticUserMsg(null);
        prevViewedSessionIdRef.current = sess.id;
        onSessionUpdated(sess);
      },
      onReasoningDelta: (delta: string) => {
        if (streamTokenRef.current !== token) return;
        setLiveReasoning((prev) => prev + delta);
      },
      onToolStart: (tool: { tool: string; label: string }) => {
        if (streamTokenRef.current !== token) return;
        setActiveTool(tool);
      },
      onToolEnd: (trace: AgentToolTrace) => {
        if (streamTokenRef.current !== token) return;
        setActiveTool(null);
        setLiveToolTraces((prev) => [...prev, trace]);
      },
      onTextDelta: (delta: string) => {
        if (streamTokenRef.current !== token) return;
        setActiveTool(null);
        setLiveText((prev) => prev + delta);
      },
      onTextReset: () => {
        if (streamTokenRef.current !== token) return;
        setLiveText("");
      },
      onDone: (session: AgentSession) => {
        if (streamTokenRef.current !== token) return;
        prevViewedSessionIdRef.current = session.id;
        onSessionUpdated(session);
      },
    };

    try {
      if (!activeSession) {
        await api.createAgentSessionStream(
          {
            prompt: text,
            selected_skills: selectedSkills,
            audio_upload_id: uploadedAudio?.id || null,
            lyrics_text: lyricsText,
            aspect_ratio: aspectRatio,
            render_mode: renderMode,
            provider_name: providerName,
            model_name: modelName,
            reasoning_effort: reasoningEffort,
            review_provider_name: providerName,
            review_model_name: modelName,
            image_model_name: imageModel,
          },
          streamHandlers,
          controller.signal,
        );
      } else {
        await api.replyAgentSessionStream(
          activeSession.id,
          {
            content: text,
            selected_skills: selectedSkills,
            audio_upload_id: uploadedAudio?.id || null,
            lyrics_text: lyricsText || undefined,
            provider_name: providerName,
            model_name: modelName,
            reasoning_effort: reasoningEffort,
          },
          streamHandlers,
          controller.signal,
        );
      }
    } catch (err) {
      if (streamTokenRef.current !== token) return;
      const isAbort = err instanceof Error && err.name === "AbortError";
      if (!isAbort) {
        notify((err as Error).message, "error");
        if (!overrideText) setPrompt(text);
        const failedSid = prevViewedSessionIdRef.current || activeSession?.id;
        if (failedSid) {
          void api
            .getAgentSession(failedSid)
            .then((fresh) => {
              if (streamTokenRef.current === token) onSessionUpdated(fresh);
            })
            .catch(() => {});
        }
      }
    } finally {
      if (streamTokenRef.current !== token) return;
      streamAbortRef.current = null;
      attachedRunIdRef.current = null;
      setStreamingSessionId(null);
      setOptimisticUserMsg(null);
      clearLiveBuffers();
    }
  };

  const handleConfirmLaunch = async () => {
    if (!activeSession) return;
    const effectiveAudioId = uploadedAudio?.id || activeSession.audio_upload_id;
    if (!effectiveAudioId) {
      notify("启动生成前请先点击「先上传歌曲音频」附上音频文件", "error");
      return;
    }
    setConfirming(true);
    try {
      const { session, job } = await api.confirmAgentSession(activeSession.id, {
        audio_upload_id: effectiveAudioId,
        lyrics_text: lyricsText || activeSession.lyrics_text,
      });
      onSessionUpdated(session);
      setLaunchedJob(job);
      onJobLaunched(job);
      notify(`方案已确认！MV《${job.title}》已进入任务队列`, "success");
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setConfirming(false);
    }
  };

  const handleChatScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distFromBottom > 120);
  };

  // Shared Dreamina / Codex Floating Composer Box
  // In compact chat mode, the /skill palette opens UPWARD (`bottom-full mb-2`) so it's NEVER clipped off-screen!
  const renderComposer = (compact = false) => (
    <div className={`relative z-30 w-full ${compact ? "max-w-[820px]" : "max-w-[780px]"} mx-auto`}>
      {/* Floating Crisp Opaque /skill Autocomplete Popover */}
      {slashOpen ? (
        <div
          className={`absolute left-0 right-0 z-50 rounded-2xl p-2 bg-white border border-slate-200 shadow-2xl shadow-sky-900/15 seed-pop-in ${
            compact ? "bottom-full mb-2" : "top-full mt-1.5"
          }`}
        >
          <div className="flex items-center justify-between px-2.5 py-1 border-b border-slate-100 text-[10.5px] font-mono text-slate-400">
            <span className="flex items-center gap-1.5">
              <BookOpen className="w-3 h-3 text-sky-500" />
              选择技能（↑↓ 选择 · Enter 挂载 · Esc 关闭）
            </span>
            <button type="button" onClick={() => setSlashOpen(false)} className="hover:text-slate-700">
              ESC
            </button>
          </div>
          <div className="max-h-52 overflow-y-auto py-1 space-y-0.5">
            {activeSession && (!slashQuery.trim() || "compact".includes(slashQuery.trim().toLowerCase())) ? (
              <button
                type="button"
                onClick={() => {
                  setSlashOpen(false);
                  setPrompt("");
                  void handleCompactContext();
                }}
                className="w-full text-left px-3 py-2 rounded-xl flex items-center justify-between gap-2 transition hover:bg-emerald-50/70 text-slate-700 border-b border-slate-100 mb-1"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-mono font-semibold text-emerald-700">/ compact</span>
                    <span className="text-[9.5px] px-1.5 py-0.2 rounded font-medium bg-emerald-50 text-emerald-700">
                      Codex 指令
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 truncate mt-0.5">
                    将早期对话无损压缩为检查点摘要，保留最近热窗口并释放上下文空间
                  </p>
                </div>
              </button>
            ) : null}
            {filteredSlashSkills.length === 0 ? (
              !activeSession || !"compact".includes(slashQuery.trim().toLowerCase()) ? (
                <div className="px-3 py-3 text-xs text-slate-400 text-center">
                  没有匹配 “/{slashQuery}” 的技能，可前往「技能库」新建
                </div>
              ) : null
            ) : (
              filteredSlashSkills.map((sk, idx) => {
                const active = idx === highlightIdx;
                const mounted = selectedSkills.includes(sk.name);
                return (
                  <button
                    key={sk.name}
                    type="button"
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => applySlashSkill(sk)}
                    className={`w-full text-left px-3 py-2 rounded-xl flex items-center justify-between gap-2 transition ${
                      active ? "bg-sky-50 text-sky-700" : "hover:bg-slate-50 text-slate-700"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-mono font-semibold">/ {sk.name}</span>
                        <span
                          className={`text-[9.5px] px-1.5 py-0.2 rounded font-medium ${
                            sk.source === "agent_skill"
                              ? "bg-sky-100 text-sky-700"
                              : "bg-slate-100 text-slate-500"
                          }`}
                        >
                          {sk.source === "agent_skill" ? "自定义" : "自带"}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">{sk.description}</p>
                    </div>
                    {mounted ? <span className="text-[10px] font-mono text-emerald-600 shrink-0">✓ 已挂载</span> : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : null}

      <div className="dreamina-composer rounded-[22px]">
        {/* Embedded Top Mode Tabs (Hero Home only) */}
        {!compact ? (
          <div className="flex items-center gap-0.5 px-1.5 pt-1.5 pb-0.5 bg-slate-100/75 rounded-t-[21px] border-b border-slate-100 overflow-x-auto">
            {[
              { id: "agent", label: "AI 导演", icon: Sparkles, active: true, onClick: () => {} },
              { id: "video", label: "视频工坊", icon: Film, active: false, onClick: () => onNavigateTab("factory") },
              { id: "image", label: "视觉生图", icon: ImageIcon, active: false, onClick: () => onNavigateTab("images") },
              { id: "style", label: "风格库", icon: Palette, active: false, onClick: () => onNavigateTab("styles") },
              { id: "skills", label: "技能库", icon: BookOpen, active: false, onClick: () => onNavigateTab("skills") },
            ].map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={t.onClick}
                  className={`whitespace-nowrap px-3.5 py-1.5 rounded-t-xl text-[12px] font-medium flex items-center gap-1.5 transition ${
                    t.active
                      ? "bg-white text-slate-900 font-semibold shadow-[0_-2px_8px_rgba(15,23,42,0.04)]"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  {t.active ? <Icon className="w-3.5 h-3.5 text-sky-500" /> : null}
                  {t.label}
                </button>
              );
            })}
          </div>
        ) : null}

        <div className={`${compact ? "p-3" : "p-3.5"} space-y-2`}>
          {/* Mounted /skill chips */}
          {selectedSkills.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {selectedSkills.map((sk) => (
                <span
                  key={sk}
                  className="seed-pop-in inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full text-[10.5px] font-mono bg-sky-50 text-sky-700 border border-sky-200"
                >
                  <span>/ {sk}</span>
                  <button
                    type="button"
                    onClick={() => toggleSkill(sk)}
                    className="p-0.5 rounded-full hover:bg-sky-200/70 transition"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </span>
              ))}
            </div>
          ) : null}

          <div className="flex items-start gap-2.5">
            {/* Tilted "+" Upload Audio Card */}
            <label
              title="上传歌曲音频（WAV / MP3 / FLAC / M4A）"
              className={`shrink-0 ${compact ? "w-10 h-10" : "w-[52px] h-[60px]"} rounded-xl border border-dashed flex flex-col items-center justify-center cursor-pointer transition-all duration-200 ${
                uploadedAudio
                  ? "bg-sky-50 border-sky-300 text-sky-600 rotate-0 shadow-xs"
                  : compact
                    ? "bg-slate-100/80 border-slate-200 text-slate-500 hover:border-sky-400 hover:text-sky-600"
                    : "bg-slate-100/80 border-slate-200/90 text-slate-400 -rotate-3 hover:rotate-0 hover:border-sky-400 hover:text-sky-600 hover:bg-sky-50/50"
              }`}
            >
              <input
                type="file"
                accept=".wav,.mp3,.flac,.m4a,.ogg,.aac,audio/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleAudioUpload(f);
                  e.currentTarget.value = "";
                }}
              />
              {uploadingAudio ? (
                <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
              ) : uploadedAudio ? (
                <>
                  <Music2 className="w-3.5 h-3.5" />
                  {!compact ? (
                    <span className="text-[9px] font-mono mt-0.5">
                      {audioMeta ? `${Math.round(audioMeta.bpm)}B` : "音频"}
                    </span>
                  ) : null}
                </>
              ) : (
                <Plus className="w-4 h-4" />
              )}
            </label>

            {/* Clean Textarea */}
            <div className="flex-1 min-w-0">
              <textarea
                ref={inputRef}
                rows={compact ? 2 : 3}
                value={prompt}
                onChange={(e) => handleTextChange(e.target.value)}
                onKeyDown={(e) => {
                  if (slashOpen) {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      setSlashOpen(false);
                      return;
                    }
                    if (filteredSlashSkills.length > 0) {
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        setHighlightIdx((p) => (p + 1) % filteredSlashSkills.length);
                        return;
                      }
                      if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setHighlightIdx((p) => (p - 1 + filteredSlashSkills.length) % filteredSlashSkills.length);
                        return;
                      }
                      if (e.key === "Enter" || e.key === "Tab") {
                        e.preventDefault();
                        applySlashSkill(filteredSlashSkills[highlightIdx]);
                        return;
                      }
                    }
                  }
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void sendMessage();
                  }
                }}
                placeholder={
                  compact
                    ? isCurrentSessionStreaming
                      ? "当前会话后台思考中，你可以自由切换其他对话/页面或刷新，完成后将自动提醒..."
                      : "继续和主控 Agent 聊天、补充细节或微调方案，输入 / 挂载技能（Enter 发送，Shift+Enter 换行）..."
                    : "聊聊你想做什么样的 MV、随口提一首歌或一段画面灵感（左侧 + 可上传音频，输入 / 挂载技能）..."
                }
                className="w-full bg-transparent text-[13px] text-slate-800 placeholder:text-slate-400 focus:outline-none resize-none leading-relaxed"
              />
              {uploadedAudio ? (
                <div className="inline-flex items-center gap-1.5 text-[10.5px] font-mono text-sky-700 bg-sky-50/90 border border-sky-100 rounded-md px-2 py-0.5">
                  <Music2 className="w-3 h-3" />
                  <span className="truncate max-w-[220px]">{uploadedAudio.filename}</span>
                  {audioMeta ? <span className="text-slate-400">· {audioMeta.duration_sec}s</span> : null}
                </div>
              ) : null}
            </div>
          </div>

          {/* Bottom Micro-Control Bar */}
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setAutoOpen((p) => !p)}
                className={`px-2.5 py-1 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1.5 transition ${
                  autoOpen ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>{aspectRatio} · {renderMode === "hybrid_image" ? "混合" : "纯码"}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSlashOpen((p) => !p);
                  setSlashQuery("");
                  setHighlightIdx(0);
                }}
                className={`px-2.5 py-1 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1.5 transition ${
                  slashOpen ? "bg-sky-50 text-sky-700 border border-sky-200" : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                <Wand2 className="w-3.5 h-3.5 text-sky-500" />
                <span>技能</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <div className="w-[230px] max-w-[54vw]">
                <ModelPickerPopover
                  kind="llm"
                  catalog={modelCatalog}
                  provider={providerName}
                  model={modelName}
                  reasoningEffort={reasoningEffort}
                  onChange={(p, m, eff) => {
                    setProviderName(p);
                    setModelName(m);
                    if (eff) setReasoningEffort(eff);
                  }}
                  onSync={handleSyncModels}
                  pill
                  direction={compact ? "up" : "down"}
                  align="right"
                />
              </div>

              <button
                type="button"
                disabled={isCurrentSessionStreaming || !prompt.trim()}
                onClick={() => void sendMessage()}
                className={`w-8 h-8 rounded-full flex items-center justify-center transition-all shrink-0 ${
                  !isCurrentSessionStreaming && prompt.trim()
                    ? "seed-btn-dark"
                    : "bg-slate-200/80 text-slate-400 cursor-not-allowed"
                }`}
              >
                {isCurrentSessionStreaming ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowUp className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {autoOpen ? (
            <div className="seed-pop-in rounded-xl bg-white border border-slate-200/80 p-3 space-y-2.5 mt-1">
              <div className="flex flex-wrap items-center gap-3 text-[11px]">
                <div className="flex items-center gap-1">
                  <span className="text-slate-400 mr-1">画幅</span>
                  {(["16:9", "9:16", "1:1"] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setAspectRatio(r)}
                      className={`px-2 py-0.5 rounded-full font-mono transition ${
                        aspectRatio === r ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  <span className="text-slate-400 mr-1">引擎</span>
                  {(
                    [
                      ["hybrid_image", "代码+生图"],
                      ["pure_code", "纯代码"],
                    ] as const
                  ).map(([m, lbl]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setRenderMode(m)}
                      className={`px-2 py-0.5 rounded-full transition ${
                        renderMode === m ? "bg-sky-600 text-white" : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                rows={2}
                value={lyricsText}
                onChange={(e) => setLyricsText(e.target.value)}
                placeholder="可选：贴入歌曲 LRC 或纯文本歌词，Agent 会结合歌词编排分镜..."
                className="seed-input w-full rounded-lg px-2.5 py-1.5 text-[11px] font-mono resize-none"
              />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );

  // ---------------- CODEX / ANTIGRAVITY-GRADE SPLIT CHAT VIEW ----------------
  if (activeSession || isCurrentSessionStreaming) {
    const sessionMessages = activeSession?.messages || [];
    const plan = activeSession?.proposed_plan || {};
    const effectiveAudio = uploadedAudio?.id || activeSession?.audio_upload_id || null;
    const latestAssistantWithChecklist = [...sessionMessages]
      .reverse()
      .find((m) => m.role === "assistant" && m.requirements_checklist && m.requirements_checklist.length > 0);
    const liveChecklist = latestAssistantWithChecklist?.requirements_checklist || [];
    const headerTitle = activeSession?.title || (optimisticUserMsg || "新对话").slice(0, 28);
    const headerPhase = activeSession?.phase || "chatting";
    const headerSkills = activeSession?.selected_skills || selectedSkills;
    return (
      <div className="flex-1 min-h-0 flex flex-col max-w-[860px] w-full mx-auto seed-step-in">
        {/* Fixed Top Conversation Header + Live Creative Blueprint Strip */}
        <div className="shrink-0 pb-3 border-b border-slate-200/70 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <span className="text-sm font-semibold text-slate-900 truncate">{headerTitle}</span>
              <span
                className={`shrink-0 text-[10px] font-medium px-2 py-0.5 rounded-full border inline-flex items-center gap-1 ${
                  isCurrentSessionStreaming
                    ? "bg-sky-50 text-sky-700 border-sky-200"
                    : headerPhase === "launched"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : headerPhase === "awaiting_confirmation"
                        ? "bg-amber-50 text-amber-700 border-amber-200"
                        : "bg-sky-50 text-sky-700 border-sky-200"
                }`}
              >
                {isCurrentSessionStreaming ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : null}
                {isCurrentSessionStreaming
                  ? "后台持续思考输出中"
                  : headerPhase === "launched"
                    ? "子 Agent 执行中"
                    : headerPhase === "awaiting_confirmation"
                      ? "分镜已就绪 · 待批准执行"
                      : "对话共创中"}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {/* Codex Context Window + Cross-Session Memory Pill */}
              {activeSession?.context_meta ? (
                <div ref={contextRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setContextOpen((p) => !p)}
                    title="查看 Codex 上下文压缩状态与长期记忆"
                    className={`px-2.5 py-1 rounded-full text-[11px] font-medium inline-flex items-center gap-1.5 transition border ${
                      contextOpen
                        ? "bg-sky-50 text-sky-700 border-sky-200"
                        : "bg-white/90 text-slate-600 border-slate-200/80 hover:border-sky-200 hover:text-sky-700"
                    }`}
                  >
                    <Brain className="w-3.5 h-3.5 text-sky-500" />
                    <span className="font-mono">{activeSession.context_meta.usage_percent}%</span>
                    {activeSession.context_meta.compacted_messages > 0 ? (
                      <span className="text-[9.5px] px-1.5 py-0.2 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                        已压缩 {activeSession.context_meta.compacted_messages}
                      </span>
                    ) : null}
                    {activeSession.context_meta.memory_facts_count > 0 ? (
                      <span className="text-[9.5px] px-1.5 py-0.2 rounded-full bg-sky-50 text-sky-700">
                        记忆 {activeSession.context_meta.memory_facts_count}
                      </span>
                    ) : null}
                  </button>

                  {contextOpen ? (
                    <div className="absolute right-0 top-full mt-2 z-50 w-[340px] max-w-[90vw] rounded-2xl bg-white border border-slate-200/90 shadow-[0_24px_60px_-14px_rgba(15,23,42,0.22)] p-3.5 space-y-3 seed-pop-in">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-slate-800 inline-flex items-center gap-1.5">
                            <Minimize2 className="w-3.5 h-3.5 text-sky-600" />
                            Codex 上下文滚动压缩
                          </span>
                          <span className="font-mono text-slate-500">
                            ~{activeSession.context_meta.estimated_tokens >= 1000
                              ? `${(activeSession.context_meta.estimated_tokens / 1000).toFixed(1)}k`
                              : activeSession.context_meta.estimated_tokens}{" "}
                            / {(activeSession.context_meta.budget_tokens / 1000).toFixed(1)}k tok
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${
                              activeSession.context_meta.usage_percent >= 88
                                ? "bg-amber-500"
                                : "bg-gradient-to-r from-sky-400 to-blue-600"
                            }`}
                            style={{ width: `${Math.max(4, activeSession.context_meta.usage_percent)}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[10.5px] text-slate-500">
                          <span>
                            热窗口原文 {activeSession.context_meta.active_messages} 条 · 已压缩{" "}
                            {activeSession.context_meta.compacted_messages} 条
                          </span>
                        </div>
                      </div>

                      {activeSession.context_meta.has_checkpoint && activeSession.context_meta.checkpoint_preview ? (
                        <div className="rounded-xl bg-slate-50 border border-slate-200/70 p-2.5 space-y-1">
                          <div className="text-[10px] font-medium text-slate-500">当前检查点摘要</div>
                          <p className="text-[11px] text-slate-700 leading-relaxed whitespace-pre-wrap line-clamp-4">
                            {activeSession.context_meta.checkpoint_preview}
                          </p>
                        </div>
                      ) : null}

                      <button
                        type="button"
                        disabled={compacting || !activeSession.context_meta.can_compact}
                        onClick={() => void handleCompactContext()}
                        className="w-full py-1.5 px-3 rounded-xl text-[11.5px] font-medium inline-flex items-center justify-center gap-1.5 transition border border-sky-200 bg-sky-50/80 text-sky-700 hover:bg-sky-100 disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        {compacting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Minimize2 className="w-3.5 h-3.5" />
                        )}
                        {compacting
                          ? "正在压缩上下文..."
                          : activeSession.context_meta.can_compact
                            ? "立即压缩早期上下文 (/compact)"
                            : "对话轮次较少，自动保持原文"}
                      </button>

                      <div className="pt-2.5 border-t border-slate-100 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-semibold text-slate-800 inline-flex items-center gap-1.5">
                            <Brain className="w-3.5 h-3.5 text-sky-600" />
                            跨会话长期记忆（.md）
                          </span>
                          {memoryFacts.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => void handleClearMemory()}
                              className="text-[10.5px] text-slate-400 hover:text-rose-500 inline-flex items-center gap-1 transition"
                            >
                              <Trash2 className="w-3 h-3" />
                              清空
                            </button>
                          ) : null}
                        </div>
                        {loadingMemory ? (
                          <div className="text-[11px] text-slate-400 py-1">加载记忆中...</div>
                        ) : memoryFacts.length === 0 ? (
                          <div className="text-[11px] text-slate-400 leading-relaxed">
                            暂无跨会话记忆。当你确认风格、画幅或渲染偏好时，主控 Agent 会自动沉淀到长期记忆中。
                          </div>
                        ) : (
                          <ul className="max-h-36 overflow-y-auto space-y-1 pr-0.5">
                            {memoryFacts.map((fact, idx) => (
                              <li
                                key={idx}
                                className="text-[11px] text-slate-600 bg-slate-50/90 rounded-lg px-2.5 py-1.5 leading-snug"
                              >
                                {fact}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {renderSessionSwitcher("right")}
              <button
                onClick={onResetSession}
                className="seed-btn-ghost shrink-0 px-3 py-1 rounded-full text-[11.5px] font-medium"
              >
                + 新对话
              </button>
            </div>
          </div>

          {/* Live Creative Spec Pill Bar (Song Confirmation + Specs) */}
          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
            {plan.title && plan.title !== "Untitled MV" ? (
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border font-medium ${
                  plan.song_confirmed
                    ? "bg-emerald-50/90 text-emerald-700 border-emerald-200"
                    : "bg-amber-50/90 text-amber-700 border-amber-200"
                }`}
              >
                {plan.song_confirmed ? <CheckCircle2 className="w-3 h-3 shrink-0" /> : <Music2 className="w-3 h-3 shrink-0" />}
                <span className="truncate max-w-[260px]">
                  {plan.song_confirmed ? "已确认曲目" : "讨论曲目"} · 《{plan.title}》
                  {plan.artist && plan.artist !== "待确认歌手" ? ` - ${plan.artist}` : ""}
                </span>
              </span>
            ) : null}
            {plan.song_genre ? (
              <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-600">
                {plan.song_genre}
              </span>
            ) : null}
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${
                effectiveAudio
                  ? "bg-emerald-50/80 text-emerald-700 border-emerald-200"
                  : "bg-slate-50 text-slate-500 border-slate-200"
              }`}
            >
              <Music2 className="w-3 h-3" />
              {effectiveAudio ? "音频已就绪" : "待上传音频"}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-600 font-mono">
              {plan.aspect_ratio || aspectRatio} · {plan.render_mode === "pure_code" ? "纯代码" : "混合渲染"}
            </span>
            {plan.palette ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-slate-200">
                {Object.values(plan.palette).slice(0, 4).map((hex, i) => (
                  <span key={i} className="w-2.5 h-2.5 rounded-full ring-1 ring-slate-200" style={{ backgroundColor: String(hex) }} />
                ))}
              </span>
            ) : null}
            {headerSkills
              .filter((sk) => visibleSkillNames.has(sk))
              .map((sk) => (
                <span key={sk} className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-100 font-mono">
                  /{sk}
                </span>
              ))}
          </div>

          {/* 3-Stage Director Workflow Strip (Story -> Timeline Storyboard -> Final Clarification) */}
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10.5px]">
            {(() => {
              const hasTimeline = Boolean((plan.timeline_storyboard && plan.timeline_storyboard.length > 0) || (plan.scenes_outline && plan.scenes_outline.length > 0));
              const storyDone = Boolean(plan.story_confirmed || hasTimeline || headerPhase === "launched");
              const timelineDone = Boolean(hasTimeline || headerPhase === "launched");
              const launchDone = headerPhase === "launched";
              const stages = [
                {
                  id: "story",
                  label: "① 故事与意境澄清",
                  status: storyDone ? "done" : "in_progress",
                },
                {
                  id: "timeline",
                  label: "② 时间轴分镜 · 转场 · 关键帧",
                  status: timelineDone ? "done" : storyDone ? "in_progress" : "pending",
                },
                {
                  id: "clarify",
                  label: "③ 最终澄清并执行",
                  status: launchDone ? "done" : headerPhase === "awaiting_confirmation" ? "in_progress" : "pending",
                },
              ];
              return <AgentRequirementsStrip items={liveChecklist.length > 0 ? liveChecklist : stages} />;
            })()}
          </div>
        </div>

        {/* Dedicated Independent Message Scroll Area (NEVER overlaps bottom composer!) */}
        <div
          ref={scrollContainerRef}
          onScroll={handleChatScroll}
          className="relative flex-1 min-h-0 overflow-y-auto py-5 pr-1 space-y-6"
        >
          {sessionMessages.map((msg, idx) => {
            const isUser = msg.role === "user";
            const isLastAssistant = !isUser && idx === sessionMessages.length - 1;
            const visibleMsgSkills = (msg.skills || []).filter((s) => visibleSkillNames.has(s));
            const visibleLoadedSkills = (msg.skills_loaded || []).filter((s) => visibleSkillNames.has(s.skill));
            return (
              <div key={idx} className="seed-step-in">
                {isUser ? (
                  <div className="flex justify-end">
                    <div className="max-w-[78%] rounded-2xl rounded-tr-sm bg-gradient-to-br from-sky-50 to-blue-50/90 border border-sky-200/70 px-4 py-2.5 text-[13px] text-slate-800 space-y-1.5 shadow-xs">
                      {visibleMsgSkills.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {visibleMsgSkills.map((s) => (
                            <span
                              key={s}
                              className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white text-sky-600 border border-sky-100"
                            >
                              /{s}
                            </span>
                          ))}
                        </div>
                      ) : null}
                      <p className="leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                    </div>
                  </div>
                ) : (
                  /* Clean Antigravity / Codex Editorial Assistant Turn */
                  <div className="group flex items-start gap-3">
                    <div className="w-7 h-7 rounded-xl bg-gradient-to-br from-seed-blue to-sky-400 text-white flex items-center justify-center shrink-0 shadow-seed-sm mt-0.5">
                      <Sparkles className="w-3.5 h-3.5" />
                    </div>
                    <div className="flex-1 min-w-0 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-900">Sonara 主控 Agent</span>
                          <span className="text-[10.5px] font-mono text-slate-400">
                            {activeSession?.model_name || modelName || "Auto"}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(msg.content);
                            setCopiedIdx(idx);
                            setTimeout(() => setCopiedIdx(null), 1200);
                          }}
                          className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
                          title="复制回复"
                        >
                          {copiedIdx === idx ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                      </div>

                      {/* Collapsible Real Native Reasoning & LangGraph Tool Trace */}
                      <AgentThinkingChain
                        reasoning={msg.reasoning}
                        toolTraces={msg.tool_traces}
                        thinkingSteps={msg.thinking_steps}
                        durationSec={msg.thinking_duration_sec}
                        skillsLoaded={visibleLoadedSkills}
                      />

                      {/* Clean Rich Markdown Assistant Prose */}
                      <ChatMarkdown content={msg.content} />

                      {/* Antigravity / Codex Interactive AskQuestion Card */}
                      {isLastAssistant && !isCurrentSessionStreaming && activeSession && activeSession.pending_questions.length > 0 ? (
                        <AskQuestionCard
                          questions={activeSession.pending_questions}
                          disabled={isCurrentSessionStreaming}
                          onSubmit={(replyText) => void sendMessage(replyText)}
                        />
                      ) : null}

                      {/* Structured Plan Confirmation Gate Card */}
                      {isLastAssistant && !isCurrentSessionStreaming && activeSession?.phase === "awaiting_confirmation" ? (
                        <div className="rounded-2xl border border-sky-200 bg-white p-4 space-y-3 shadow-[0_12px_34px_-18px_rgba(2,132,199,0.28)]">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="text-[10px] font-mono uppercase tracking-wider text-sky-600">
                                导演执行方案确认
                              </div>
                              <div className="text-sm font-semibold text-slate-900 mt-0.5">
                                《{plan.title || headerTitle}》
                                {plan.artist && plan.artist !== "待确认歌手" ? ` — ${plan.artist}` : ""}
                                {plan.song_version ? `（${plan.song_version}）` : ""} · {plan.aspect_ratio || "16:9"} ·{" "}
                                {plan.render_mode === "pure_code" ? "100% 纯代码" : "代码+AI生图"}
                              </div>
                              {(plan.song_genre || plan.song_story || plan.song_theme) ? (
                                <p className="text-[11.5px] text-slate-500 mt-1 leading-relaxed">
                                  {plan.song_genre ? `[${plan.song_genre}] ` : ""}
                                  {plan.song_story || plan.song_theme}
                                </p>
                              ) : null}
                            </div>
                            {plan.palette ? (
                              <div className="flex items-center gap-1">
                                {Object.values(plan.palette).map((hex, i) => (
                                  <span
                                    key={i}
                                    className="w-4 h-4 rounded-full border border-white shadow-sm ring-1 ring-slate-200"
                                    style={{ backgroundColor: String(hex) }}
                                  />
                                ))}
                              </div>
                            ) : null}
                          </div>

                          {plan.timeline_storyboard && plan.timeline_storyboard.length > 0 ? (
                            <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
                              {plan.timeline_storyboard.map((sc, i) => {
                                const tcRange =
                                  sc.timecode_range ||
                                  `${Math.floor(sc.start_sec / 60)
                                    .toString()
                                    .padStart(2, "0")}:${(sc.start_sec % 60).toFixed(1).padStart(4, "0")} - ${Math.floor(
                                    sc.end_sec / 60,
                                  )
                                    .toString()
                                    .padStart(2, "0")}:${(sc.end_sec % 60).toFixed(1).padStart(4, "0")}`;
                                return (
                                  <div
                                    key={sc.scene_id || i}
                                    className="rounded-xl bg-slate-50/90 border border-slate-200/75 p-3 space-y-2"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex items-center gap-2 min-w-0">
                                        <span className="px-2 py-0.5 rounded-md bg-sky-600 text-white font-mono text-[10.5px] font-semibold shrink-0">
                                          {tcRange}
                                        </span>
                                        <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200/80 text-[10px] font-medium shrink-0">
                                          {sc.section_label || `幕 ${i + 1}`}
                                        </span>
                                        <span className="text-xs font-semibold text-slate-900 truncate">
                                          {sc.title}
                                        </span>
                                      </div>
                                    </div>

                                    {sc.lyric_range ? (
                                      <div className="text-[11px] text-sky-700/90 bg-sky-50/60 border border-sky-100 rounded-lg px-2.5 py-1">
                                        ♪ {sc.lyric_range}
                                      </div>
                                    ) : null}

                                    <p className="text-[11.5px] text-slate-700 leading-relaxed">{sc.visual_design}</p>

                                    {(sc.camera_motion || sc.lyric_design) ? (
                                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10.5px] text-slate-500">
                                        {sc.camera_motion ? <span>运镜：{sc.camera_motion}</span> : null}
                                        {sc.lyric_design ? <span>歌词动效：{sc.lyric_design}</span> : null}
                                      </div>
                                    ) : null}

                                    {sc.keyframes && sc.keyframes.length > 0 ? (
                                      <div className="space-y-1 pt-1 border-t border-slate-200/60">
                                        <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">
                                          时间轴关键帧卡点 ({sc.keyframes.length})
                                        </div>
                                        <div className="space-y-1">
                                          {sc.keyframes.map((kf, kIdx) => (
                                            <div
                                              key={kIdx}
                                              className="flex items-start gap-2 text-[11px] bg-white rounded-lg border border-slate-200/70 px-2.5 py-1.5"
                                            >
                                              <span className="font-mono text-[10px] font-semibold text-sky-700 bg-sky-50 border border-sky-200/70 px-1.5 py-0.2 rounded shrink-0 mt-0.5">
                                                ◆ {kf.timecode || `${kf.time_sec}s`}
                                              </span>
                                              <div className="min-w-0 flex-1 leading-snug">
                                                <span className="text-slate-800">{kf.visual_moment}</span>
                                                {kf.lyric_cue ? (
                                                  <span className="text-slate-400"> · 「{kf.lyric_cue}」</span>
                                                ) : null}
                                              </div>
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    ) : null}

                                    {(sc.transition_in || sc.transition_out) ? (
                                      <div className="flex flex-wrap items-center gap-2 pt-1 text-[10.5px] text-slate-600">
                                        {sc.transition_in ? (
                                          <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200/80">
                                            ⇄ 入场：{sc.transition_in}
                                          </span>
                                        ) : null}
                                        {sc.transition_out ? (
                                          <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200/80">
                                            ⇄ 出场：{sc.transition_out}
                                          </span>
                                        ) : null}
                                      </div>
                                    ) : null}
                                  </div>
                                );
                              })}
                            </div>
                          ) : plan.scenes_outline && plan.scenes_outline.length > 0 ? (
                            <div className="space-y-1.5 rounded-xl bg-slate-50/80 border border-slate-100 p-3 text-xs text-slate-700">
                              {plan.scenes_outline.map((line, i) => (
                                <div key={i} className="flex items-center gap-2">
                                  <span className="w-1.5 h-1.5 rounded-full bg-sky-500 shrink-0" />
                                  <span>{line}</span>
                                </div>
                              ))}
                            </div>
                          ) : null}

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                            {!effectiveAudio ? (
                              <label className="seed-btn-ghost px-3.5 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer border-sky-300 text-sky-700">
                                <Music2 className="w-3.5 h-3.5" />
                                {uploadingAudio ? "上传中..." : "先上传歌曲音频"}
                                <input
                                  type="file"
                                  accept=".wav,.mp3,.flac,.m4a,.ogg,.aac,audio/*"
                                  className="hidden"
                                  onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    if (f) void handleAudioUpload(f);
                                    e.currentTarget.value = "";
                                  }}
                                />
                              </label>
                            ) : (
                              <span className="text-[11px] font-medium text-emerald-600 inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                歌曲音频已就绪
                              </span>
                            )}

                              <button
                                type="button"
                                disabled={confirming || !effectiveAudio}
                                onClick={() => void handleConfirmLaunch()}
                                className="seed-btn px-5 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
                              >
                                {confirming ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                                批准时间轴分镜并启动执行
                              </button>
                            </div>
                            <p className="text-[10.5px] text-slate-400">
                              请做最后澄清确认：如需微调任意时间码、关键帧画面或转场切点，直接在下方留言即可继续修改
                            </p>
                        </div>
                      ) : null}

                      {/* Live Real-Time Multi-Stage Render Monitor (Safe to exit — continues in background queue!) */}
                      {msg.job_id && launchedJob ? (
                        <LiveRenderProgressCard
                          job={launchedJob}
                          onBackgroundContinue={() => {
                            notify("任务已在后台队列持续渲染，你可以随时自由创作或查看进度", "info");
                            onResetSession();
                          }}
                          onOpenQueue={() => onNavigateTab("tasks")}
                          onOpenFactory={() => onNavigateTab("factory")}
                        />
                      ) : null}
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {/* Optimistic User Bubble + Live Thinking Timeline while waiting for Agent! */}
          {optimisticUserMsg ? (
            <div className="flex justify-end seed-step-in">
              <div className="max-w-[78%] rounded-2xl rounded-tr-sm bg-gradient-to-br from-sky-50 to-blue-50/90 border border-sky-200/70 px-4 py-2.5 text-[13px] text-slate-800">
                <p className="leading-relaxed whitespace-pre-wrap">{optimisticUserMsg}</p>
              </div>
            </div>
          ) : null}

          {isCurrentSessionStreaming ? (
            <AgentThinkingTimeline
              skills={selectedSkills}
              modelName={activeSession?.active_run?.model_name || activeSession?.model_name || modelName}
              liveReasoning={liveReasoning}
              liveText={liveText}
              activeTool={activeTool}
              liveToolTraces={liveToolTraces}
              startedAtIso={liveStartedAtIso || activeSession?.active_run?.started_at || null}
            />
          ) : null}

          <div ref={bottomRef} className="h-2" />
        </div>

        {/* Floating Scroll-to-Bottom Pill when scrolled up */}
        {showScrollBottom ? (
          <div className="relative h-0 flex justify-center">
            <button
              type="button"
              onClick={() => bottomRef.current?.scrollIntoView({ behavior: "smooth" })}
              className="absolute -top-10 px-3 py-1 rounded-full bg-white border border-slate-200 shadow-md text-[11px] text-slate-600 hover:text-sky-600 inline-flex items-center gap-1 transition"
            >
              <ArrowDown className="w-3 h-3" />
              回到最新对话
            </button>
          </div>
        ) : null}

        {/* Docked Bottom Input Bar (Separate flex item: ZERO overlap with messages above!) */}
        <div className="shrink-0 pt-2.5 pb-2 border-t border-slate-100/80">
          {renderComposer(true)}
        </div>
      </div>
    );
  }

  // ---------------- DREAMINA-STYLE HERO HOME VIEW ----------------
  return (
    <div className="pt-6 sm:pt-10 space-y-6 seed-step-in">
      <div className="text-center space-y-4">
        <h1 className="text-[28px] sm:text-[34px] font-medium tracking-tight text-slate-900 leading-tight">
          Create <span className="font-serif italic font-normal text-slate-900">anything</span> you imagine
        </h1>

        <div className="flex flex-wrap items-center justify-center gap-2.5">
          <div className="seed-segmented p-1">
            <button
              type="button"
              className="px-6 py-1.5 rounded-full text-xs font-medium bg-slate-900 text-white shadow-sm transition"
            >
              对话创作
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab("factory")}
              className="px-6 py-1.5 rounded-full text-xs font-medium text-slate-600 hover:text-slate-900 transition"
            >
              视频工坊
            </button>
          </div>
          {renderSessionSwitcher("center")}
        </div>
      </div>

      {renderComposer(false)}

      {/* THE SIGNATURE /skill HORIZONTAL PILL ROW */}
      <div className="max-w-[960px] mx-auto flex flex-wrap items-center justify-center gap-2">
        {featuredSkills.map((sk) => {
          const active = selectedSkills.includes(sk.name);
          return (
            <button
              key={sk.name}
              type="button"
              onClick={() => toggleSkill(sk.name)}
              title={sk.description}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[12px] font-medium ${
                active ? "dreamina-skill-pill-active" : "dreamina-skill-pill text-slate-700"
              }`}
            >
              <span className="text-slate-400 font-mono">/</span>
              <span>{sk.name}</span>
              {sk.badge ? (
                <span
                  className={`text-[9.5px] font-medium px-1.5 py-0.5 rounded-md leading-none ${
                    sk.badge === "Hot" ? "bg-orange-50 text-orange-500" : "bg-sky-50 text-sky-600"
                  }`}
                >
                  {sk.badge}
                </span>
              ) : null}
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => onNavigateTab("skills")}
          className="dreamina-skill-pill inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full text-[12px] font-medium text-slate-600 hover:text-slate-900"
        >
          <span>更多技能</span>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
        </button>
      </div>

      {/* Bottom LibTV / Seedance Editorial Visual Showcase Strip */}
      <div className="max-w-[980px] mx-auto pt-4 grid grid-cols-1 md:grid-cols-12 gap-3.5">
        <div
          onClick={() => {
            setSelectedSkills(["cinematic-long-take", "kinetic-typography"]);
            setPrompt("为这首歌打造一支月下琉璃质感的电影级 MV，蓝白光影随鼓点流动");
            inputRef.current?.focus();
          }}
          className="md:col-span-4 relative rounded-2xl overflow-hidden cursor-pointer group min-h-[164px] p-4 flex flex-col justify-end shadow-seed-md"
        >
          <img
            src="/assets/card-stage.jpg"
            alt="Moonlit Crystal Cinema"
            className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-900/20 to-transparent" />
          <div className="relative z-10 space-y-1">
            <div className="text-[15px] font-semibold text-white leading-snug tracking-tight">
              月下琉璃 · 电影级 MV
            </div>
            <p className="text-[11px] text-sky-100/90">
              一键填入灵感，与 AI 导演共创分镜与成片
            </p>
          </div>
        </div>

        <div className="md:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-3">
          {[
            {
              title: "视频工坊",
              sub: "三步导音 · 节拍波形 · 实时渲染",
              badge: "热门",
              img: "/assets/card-cinema.png",
              onClick: () => onNavigateTab("factory"),
            },
            {
              title: "视觉生图",
              sub: "文生图 · 图生图 · 多图融合创作",
              badge: "上新",
              img: "/assets/card-prism.png",
              onClick: () => onNavigateTab("images"),
            },
            {
              title: "风格库",
              sub: "五色自定义调色板 · 律动节奏定制",
              badge: "",
              img: "/assets/login-hero.png",
              onClick: () => onNavigateTab("styles"),
            },
            {
              title: "创作技能库",
              sub: "Markdown 富文本 · 镜头排版随时调用",
              badge: "上新",
              img: "/assets/card-stage.jpg",
              onClick: () => onNavigateTab("skills"),
            },
          ].map((card) => (
            <button
              key={card.title}
              type="button"
              onClick={card.onClick}
              className="group seed-card rounded-2xl p-2.5 flex items-center gap-3 text-left"
            >
              <div className="w-[74px] h-[54px] rounded-xl overflow-hidden shrink-0 bg-sky-50 border border-slate-100">
                <img
                  src={card.img}
                  alt={card.title}
                  className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-110"
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold text-slate-800 truncate">{card.title}</span>
                  {card.badge ? (
                    <span
                      className={`text-[9px] px-1.5 py-0.5 rounded font-medium ${
                        card.badge === "热门" ? "bg-orange-50 text-orange-500" : "bg-sky-50 text-sky-600"
                      }`}
                    >
                      {card.badge}
                    </span>
                  ) : null}
                </div>
                <p className="text-[11px] text-slate-500 truncate mt-0.5">{card.sub}</p>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
