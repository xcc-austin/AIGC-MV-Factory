import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { LoginShowcasePage } from "@/components/auth/LoginShowcasePage";
import { CanvasStudio } from "@/components/canvas/CanvasStudio";
import { useToast } from "@/components/common/ToastProvider";
import { DreaminaCreateHub } from "@/components/create/DreaminaCreateHub";
import { FactoryWorkspace } from "@/components/factory/FactoryWorkspace";
import { AssetsHistoryView } from "@/components/history/AssetsHistoryView";
import { ImageStudio } from "@/components/images/ImageStudio";
import { StudioShell, type AgentCompletionAlert, type StudioTab } from "@/components/layout/StudioShell";
import { ModelCenterView } from "@/components/queue/ModelCenterView";
import { TaskQueueView } from "@/components/queue/TaskQueueView";
import { SkillStudio } from "@/components/skills/SkillStudio";
import { StyleLab } from "@/components/styles/StyleLab";
import { api } from "@/lib/api";
import type {
  AgentSession,
  AgentSkill,
  GeneratedImage,
  ModelCatalog,
  MVJob,
  StyleProfile,
  SystemStatus,
} from "@/lib/types";

const SESSION_STORAGE_ID_KEY = "sonara_active_session_id";
const SESSION_STORAGE_TAB_KEY = "sonara_active_tab";
const VALID_TABS: StudioTab[] = ["create", "history", "factory", "tasks", "images", "styles", "skills", "models"];

function stripMarkdownPreview(raw: string): string {
  return (raw || "")
    .replace(/[#>*`_~\-\[\]()]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 110);
}

export default function StudioHomePage() {
  const { notify } = useToast();
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [username, setUsername] = useState<string | null>(null);
  const [loginUser, setLoginUser] = useState("director");
  const [loginPass, setLoginPass] = useState("director");
  const [loginErr, setLoginErr] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);

  const [activeTab, setActiveTab] = useState<StudioTab>("create");
  const [focusedJobId, setFocusedJobId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [activeSession, setActiveSession] = useState<AgentSession | null>(null);
  const [unreadCompletedIds, setUnreadCompletedIds] = useState<Set<string>>(() => new Set());
  const [completedAgentAlerts, setCompletedAgentAlerts] = useState<AgentCompletionAlert[]>([]);
  const [jobs, setJobs] = useState<MVJob[]>([]);
  const [images, setImages] = useState<GeneratedImage[]>([]);
  const [canvasIncomingImage, setCanvasIncomingImage] = useState<GeneratedImage | null>(null);
  const [styles, setStyles] = useState<StyleProfile[]>([]);
  const [skills, setSkills] = useState<AgentSkill[]>([]);
  const [system, setSystem] = useState<SystemStatus | null>(null);
  const [modelCatalog, setModelCatalog] = useState<ModelCatalog | null>(null);

  const activeTabRef = useRef<StudioTab>(activeTab);
  const activeSessionIdRef = useRef<string | null>(activeSession?.id ?? null);
  const prevRunningMapRef = useRef<Map<string, { runId: string; title: string }>>(new Map());
  const hasRestoredSessionRef = useRef(false);

  useEffect(() => {
    activeTabRef.current = activeTab;
    if (typeof window !== "undefined" && VALID_TABS.includes(activeTab)) {
      window.sessionStorage.setItem(SESSION_STORAGE_TAB_KEY, activeTab);
    }
  }, [activeTab]);

  useEffect(() => {
    activeSessionIdRef.current = activeSession?.id ?? null;
    if (typeof window !== "undefined") {
      if (activeSession?.id) {
        window.sessionStorage.setItem(SESSION_STORAGE_ID_KEY, activeSession.id);
      } else if (hasRestoredSessionRef.current) {
        window.sessionStorage.removeItem(SESSION_STORAGE_ID_KEY);
      }
    }
  }, [activeSession?.id]);

  const runningJobs = useMemo(
    () => jobs.filter((j) => !["completed", "failed", "cancelled"].includes(j.status)),
    [jobs],
  );

  const runningSessions = useMemo(
    () => sessions.filter((s) => s.active_run?.status === "running"),
    [sessions],
  );

  const dismissAgentAlert = useCallback((alertId: string) => {
    setCompletedAgentAlerts((prev) => prev.filter((a) => a.id !== alertId));
  }, []);

  const clearSessionUnread = useCallback((sessionId: string) => {
    setUnreadCompletedIds((prev) => {
      if (!prev.has(sessionId)) return prev;
      const next = new Set(prev);
      next.delete(sessionId);
      return next;
    });
    setCompletedAgentAlerts((prev) => prev.filter((a) => a.sessionId !== sessionId));
  }, []);

  const reconcileSessionsList = useCallback((nextList: AgentSession[]) => {
    const prevRunning = prevRunningMapRef.current;
    const nextRunning = new Map<string, { runId: string; title: string }>();
    const byId = new Map<string, AgentSession>();

    for (const sess of nextList) {
      byId.set(sess.id, sess);
      if (sess.active_run?.status === "running") {
        nextRunning.set(sess.id, { runId: sess.active_run.run_id, title: sess.title });
      }
    }

    // Detect background Agent runs that just finished!
    for (const [sid, meta] of prevRunning.entries()) {
      if (nextRunning.has(sid)) continue;
      const finishedSess = byId.get(sid);
      if (!finishedSess) continue;
      const lastMsg = finishedSess.messages[finishedSess.messages.length - 1];
      if (!lastMsg || lastMsg.role !== "assistant") continue;

      const isCurrentlyViewing = activeTabRef.current === "create" && activeSessionIdRef.current === sid;
      if (isCurrentlyViewing) {
        // Safety sync if the user is viewing this exact session (e.g. SSE re-attach missed final frame)
        setActiveSession((curr) => (curr && curr.id === sid ? finishedSess : curr));
      } else {
        setUnreadCompletedIds((prev) => {
          const next = new Set(prev);
          next.add(sid);
          return next;
        });
        const alertItem: AgentCompletionAlert = {
          id: `${meta.runId || sid}-${Date.now()}`,
          sessionId: sid,
          title: finishedSess.title || meta.title,
          phase: finishedSess.phase,
          preview: stripMarkdownPreview(lastMsg.content),
          finishedAt: Date.now(),
        };
        setCompletedAgentAlerts((prev) => [alertItem, ...prev.filter((a) => a.sessionId !== sid)].slice(0, 3));
      }
    }

    prevRunningMapRef.current = nextRunning;
    setSessions(nextList);
  }, []);

  // Auto-dismiss completion alerts after 18s (unread badge stays in sidebar until user opens the session)
  useEffect(() => {
    if (completedAgentAlerts.length === 0) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setCompletedAgentAlerts((prev) => prev.filter((a) => now - a.finishedAt < 18_000));
    }, 2000);
    return () => window.clearInterval(timer);
  }, [completedAgentAlerts.length]);

  const refreshSystem = useCallback(async () => {
    try {
      const [sys, models] = await Promise.all([api.systemStatus(), api.getModels()]);
      setSystem(sys);
      setModelCatalog(models);
    } catch {
      // ignore
    }
  }, []);

  const refreshJobs = useCallback(async () => {
    try {
      setJobs(await api.listJobs());
    } catch {
      // ignore
    }
  }, []);

  const refreshSessions = useCallback(async (): Promise<AgentSession[]> => {
    try {
      const list = await api.listAgentSessions();
      reconcileSessionsList(list);
      return list;
    } catch {
      return [];
    }
  }, [reconcileSessionsList]);

  const refreshImages = useCallback(async () => {
    try {
      setImages(await api.listImages());
    } catch {
      // ignore
    }
  }, []);

  const refreshStyles = useCallback(async () => {
    try {
      setStyles(await api.listStyles());
    } catch {
      // ignore
    }
  }, []);

  const refreshSkills = useCallback(async () => {
    try {
      const [list] = await Promise.all([api.listSkills(), refreshSystem()]);
      setSkills(list);
    } catch {
      // ignore
    }
  }, [refreshSystem]);

  const loadAll = useCallback(async () => {
    const [, , fetchedSessions] = await Promise.all([
      refreshSystem(),
      refreshJobs(),
      refreshSessions(),
      refreshImages(),
      refreshStyles(),
      api.listSkills().then(setSkills).catch(() => {}),
    ]);

    // On initial mount / page refresh, seamlessly restore the user's previous tab and active conversation
    // so an ongoing Agent turn immediately re-attaches via SSE without interruption!
    if (!hasRestoredSessionRef.current && typeof window !== "undefined") {
      hasRestoredSessionRef.current = true;
      const savedTab = window.sessionStorage.getItem(SESSION_STORAGE_TAB_KEY) as StudioTab | null;
      if (savedTab && VALID_TABS.includes(savedTab)) {
        setActiveTab(savedTab);
      }
      const savedSessionId = window.sessionStorage.getItem(SESSION_STORAGE_ID_KEY);
      if (savedSessionId) {
        const match = fetchedSessions.find((s) => s.id === savedSessionId);
        if (match) {
          setActiveSession(match);
        } else {
          window.sessionStorage.removeItem(SESSION_STORAGE_ID_KEY);
        }
      }
    }
  }, [refreshJobs, refreshSessions, refreshImages, refreshStyles, refreshSystem]);

  const bootstrap = useCallback(async () => {
    try {
      const me = await api.me();
      if (me.authenticated && me.username) {
        setUsername(me.username);
        await loadAll();
      }
    } finally {
      setCheckingAuth(false);
    }
  }, [loadAll]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Keep background video queue status live across every tab so leaving a page never cancels or loses progress
  useEffect(() => {
    if (!username || runningJobs.length === 0) return;
    const timer = window.setInterval(() => {
      void refreshJobs();
    }, 3500);
    return () => window.clearInterval(timer);
  }, [username, runningJobs.length, refreshJobs]);

  // Keep background Agent conversations live across every tab & detect completions immediately!
  useEffect(() => {
    if (!username || runningSessions.length === 0) return;
    const timer = window.setInterval(() => {
      void refreshSessions();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [username, runningSessions.length, refreshSessions]);

  // Refresh sessions when browser window regains focus so background completions appear right away
  useEffect(() => {
    if (!username) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void refreshSessions();
      }
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [username, refreshSessions]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loginUser.trim() || !loginPass.trim()) {
      setLoginErr("请输入账号与密码");
      return;
    }
    setLoggingIn(true);
    setLoginErr("");
    try {
      const res = await api.login(loginUser.trim(), loginPass);
      if (res.authenticated && res.username) {
        setUsername(res.username);
        await loadAll();
        notify("欢迎回到 Sonara", "success");
      }
    } catch (err) {
      setLoginErr((err as Error).message);
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await api.logout();
    setUsername(null);
    setActiveSession(null);
    setUnreadCompletedIds(new Set());
    setCompletedAgentAlerts([]);
    prevRunningMapRef.current = new Map();
    if (typeof window !== "undefined") {
      window.sessionStorage.removeItem(SESSION_STORAGE_ID_KEY);
      window.sessionStorage.removeItem(SESSION_STORAGE_TAB_KEY);
    }
    notify("已退出登录", "info");
  };

  const handleSelectSession = async (id: string) => {
    clearSessionUnread(id);
    try {
      const sess = await api.getAgentSession(id);
      setActiveSession(sess);
      setActiveTab("create");
      // Also upsert fresh session into list so running status is immediately accurate
      setSessions((prev) => {
        const exists = prev.some((item) => item.id === sess.id);
        return exists ? prev.map((item) => (item.id === sess.id ? sess : item)) : [sess, ...prev];
      });
    } catch (err) {
      notify((err as Error).message, "error");
    }
  };

  const handleSessionUpdated = useCallback(
    (sess: AgentSession) => {
      setActiveSession(sess);
      clearSessionUnread(sess.id);
      // Synchronously upsert into sessions + update running tracker so sidebar & poller engage immediately
      setSessions((prev) => {
        const nextList = [sess, ...prev.filter((item) => item.id !== sess.id)];
        if (sess.active_run?.status === "running") {
          prevRunningMapRef.current.set(sess.id, {
            runId: sess.active_run.run_id,
            title: sess.title,
          });
        } else {
          prevRunningMapRef.current.delete(sess.id);
        }
        return nextList;
      });
      void refreshSessions();
    },
    [clearSessionUnread, refreshSessions],
  );

  const handleDeleteSession = async (id: string) => {
    await api.deleteAgentSession(id);
    clearSessionUnread(id);
    prevRunningMapRef.current.delete(id);
    if (activeSession?.id === id) setActiveSession(null);
    await refreshSessions();
    notify("已删除对话会话", "info");
  };

  const handleSendImageToCanvas = useCallback((img: GeneratedImage) => {
    setCanvasIncomingImage(img);
    setActiveTab("canvas");
  }, []);

  if (checkingAuth) {
    return (
      <div className="min-h-screen dreamina-canvas flex items-center justify-center">
        <Loader2 className="w-6 h-6 text-sky-500 animate-spin" />
      </div>
    );
  }

  if (!username) {
    return (
      <LoginShowcasePage
        loginUser={loginUser}
        loginPass={loginPass}
        loginErr={loginErr}
        loggingIn={loggingIn}
        onChangeUser={setLoginUser}
        onChangePass={setLoginPass}
        onSubmit={handleLogin}
      />
    );
  }

  return (
    <StudioShell
      activeTab={activeTab}
      fullHeight={activeTab === "create" && Boolean(activeSession)}
      wideCanvas={activeTab === "canvas"}
      onSelectTab={setActiveTab}
      sessions={sessions}
      activeSessionId={activeSession?.id ?? null}
      unreadCompletedIds={unreadCompletedIds}
      completedAgentAlerts={completedAgentAlerts}
      onDismissAgentAlert={dismissAgentAlert}
      runningJobs={runningJobs}
      onSelectSession={(id) => void handleSelectSession(id)}
      onNewCreate={() => {
        setActiveSession(null);
        setActiveTab("create");
      }}
      onDeleteSession={(id) => void handleDeleteSession(id)}
      onOpenRunningJob={(jobId) => {
        setFocusedJobId(jobId);
        setActiveTab("factory");
      }}
      username={username}
      system={system}
      onLogout={handleLogout}
    >
      {activeTab === "create" ? (
        <DreaminaCreateHub
          skills={skills}
          modelCatalog={modelCatalog}
          sessions={sessions}
          activeSession={activeSession}
          unreadCompletedIds={unreadCompletedIds}
          jobs={jobs}
          onCatalogSynced={setModelCatalog}
          onSelectSession={(id) => void handleSelectSession(id)}
          onSessionUpdated={handleSessionUpdated}
          onJobLaunched={() => {
            void refreshJobs();
          }}
          onResetSession={() => setActiveSession(null)}
          onNavigateTab={setActiveTab}
        />
      ) : null}
      {activeTab === "canvas" ? (
        <CanvasStudio
          modelCatalog={modelCatalog}
          incomingImage={canvasIncomingImage}
          onConsumedIncomingImage={() => setCanvasIncomingImage(null)}
          onImagesChanged={refreshImages}
          onCatalogSynced={setModelCatalog}
          onJobCreated={(job) => {
            void refreshJobs();
            setFocusedJobId(job.id);
          }}
        />
      ) : null}
      {activeTab === "history" ? (
        <AssetsHistoryView
          sessions={sessions}
          jobs={jobs}
          images={images}
          onRefreshAll={loadAll}
          onSelectSession={(id) => void handleSelectSession(id)}
          onDeleteSession={handleDeleteSession}
          onOpenJobInFactory={(jobId) => {
            setFocusedJobId(jobId);
            setActiveTab("factory");
          }}
          onStartNewChat={() => {
            setActiveSession(null);
            setActiveTab("create");
          }}
        />
      ) : null}
      {activeTab === "factory" ? (
        <FactoryWorkspace
          jobs={jobs}
          focusedJobId={focusedJobId}
          styles={styles}
          skills={skills}
          modelCatalog={modelCatalog}
          onCatalogSynced={setModelCatalog}
          onRefreshJobs={refreshJobs}
          onOpenStyleLab={() => setActiveTab("styles")}
        />
      ) : null}
      {activeTab === "tasks" ? (
        <TaskQueueView
          jobs={jobs}
          onRefreshJobs={refreshJobs}
          onOpenJobInVideo={(jobId) => {
            setFocusedJobId(jobId);
            setActiveTab("factory");
          }}
        />
      ) : null}
      {activeTab === "styles" ? <StyleLab styles={styles} onRefresh={refreshStyles} /> : null}
      {activeTab === "skills" ? <SkillStudio skills={skills} onRefreshSkills={refreshSkills} /> : null}
      {activeTab === "images" ? (
        <ImageStudio
          images={images}
          modelCatalog={modelCatalog}
          configured={Boolean(system?.image_provider_configured)}
          onImagesChanged={setImages}
          onCatalogSynced={setModelCatalog}
        />
      ) : null}
      {activeTab === "models" ? (
        <ModelCenterView
          system={system}
          modelCatalog={modelCatalog}
          onCatalogSynced={setModelCatalog}
        />
      ) : null}
    </StudioShell>
  );
}
