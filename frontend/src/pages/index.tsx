import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { LoginShowcasePage } from "@/components/auth/LoginShowcasePage";
import { CanvasStudio } from "@/components/canvas/CanvasStudio";
import { useToast } from "@/components/common/ToastProvider";
import { DreaminaCreateHub } from "@/components/create/DreaminaCreateHub";
import { FactoryWorkspace } from "@/components/factory/FactoryWorkspace";
import { AssetsHistoryView } from "@/components/history/AssetsHistoryView";
import { ImageStudio } from "@/components/images/ImageStudio";
import { StudioShell, type StudioTab } from "@/components/layout/StudioShell";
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
  const [jobs, setJobs] = useState<MVJob[]>([]);
  const [images, setImages] = useState<GeneratedImage[]>([]);
  const [canvasIncomingImage, setCanvasIncomingImage] = useState<GeneratedImage | null>(null);
  const [styles, setStyles] = useState<StyleProfile[]>([]);
  const [skills, setSkills] = useState<AgentSkill[]>([]);
  const [system, setSystem] = useState<SystemStatus | null>(null);
  const [modelCatalog, setModelCatalog] = useState<ModelCatalog | null>(null);

  const runningJobs = useMemo(
    () => jobs.filter((j) => !["completed", "failed", "cancelled"].includes(j.status)),
    [jobs],
  );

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

  const refreshSessions = useCallback(async () => {
    try {
      setSessions(await api.listAgentSessions());
    } catch {
      // ignore
    }
  }, []);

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
    await Promise.all([
      refreshSystem(),
      refreshJobs(),
      refreshSessions(),
      refreshImages(),
      refreshStyles(),
      api.listSkills().then(setSkills).catch(() => {}),
    ]);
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

  // Keep background queue status live across every tab so leaving a page never cancels or loses progress
  useEffect(() => {
    if (!username || runningJobs.length === 0) return;
    const timer = window.setInterval(() => {
      void refreshJobs();
    }, 3500);
    return () => window.clearInterval(timer);
  }, [username, runningJobs.length, refreshJobs]);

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
    notify("已退出登录", "info");
  };

  const handleSelectSession = async (id: string) => {
    try {
      const sess = await api.getAgentSession(id);
      setActiveSession(sess);
      setActiveTab("create");
    } catch (err) {
      notify((err as Error).message, "error");
    }
  };

  const handleDeleteSession = async (id: string) => {
    await api.deleteAgentSession(id);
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
          jobs={jobs}
          onCatalogSynced={setModelCatalog}
          onSelectSession={(id) => void handleSelectSession(id)}
          onSessionUpdated={(sess) => {
            setActiveSession(sess);
            void refreshSessions();
          }}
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
