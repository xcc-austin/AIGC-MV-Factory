import type {
  AgentActiveRun,
  AgentSession,
  AgentSkill,
  AgentToolTrace,
  AudioPreviewMeta,
  AuthStatus,
  GeneratedImage,
  ImageSession,
  ModelCatalog,
  MVJob,
  StyleProfile,
  StyleProfileInput,
  SystemStatus,
  UploadReference,
  UserProvider,
  UserProviderTestResult,
  VendorPreset,
} from "./types";

const BASE = "/api/backend";

export function mediaUrl(apiPath: string): string {
  if (!apiPath) return "";
  if (apiPath.startsWith("http")) return apiPath;
  if (apiPath.startsWith("/api/")) {
    return `${BASE}${apiPath.slice(4)}`;
  }
  return `${BASE}${apiPath}`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    credentials: "include",
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    let detail = `请求失败 (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) {
        if (typeof body.detail === "string") {
          detail = body.detail;
        } else if (Array.isArray(body.detail)) {
          detail = body.detail.map((item: { msg?: string }) => item.msg || JSON.stringify(item)).join("；");
        } else {
          detail = JSON.stringify(body.detail);
        }
      }
    } catch {
      // ignore json parse failure
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export interface AgentStreamHandlers {
  onMeta?: (meta: { session_id: string; run_id?: string; model_name?: string }) => void;
  onSession?: (session: AgentSession) => void;
  onReasoningDelta?: (delta: string) => void;
  onToolStart?: (tool: { tool: string; label: string }) => void;
  onToolEnd?: (trace: AgentToolTrace) => void;
  onTextDelta?: (delta: string) => void;
  onTextReset?: () => void;
  onDone?: (session: AgentSession) => void;
  onError?: (detail: string) => void;
}

async function consumeSSE(
  res: Response,
  handlers: AgentStreamHandlers,
): Promise<AgentSession | null> {
  if (!res.ok) {
    let detail = `流式请求失败 (${res.status})`;
    try {
      const errBody = await res.json();
      if (typeof errBody?.detail === "string") detail = errBody.detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }

  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error("浏览器不支持 SSE 流式读取");
  }

  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let finalSession: AgentSession | null = null;
  let streamError: string | null = null;

  const dispatchFrame = (rawFrame: string) => {
    const lines = rawFrame.split(/\r?\n/);
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    const rawData = dataLines.join("\n");
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawData) as Record<string, unknown>;
    } catch {
      return;
    }

    if (eventName === "meta") {
      handlers.onMeta?.(parsed as { session_id: string; run_id?: string; model_name?: string });
    } else if (eventName === "session" && parsed.session) {
      handlers.onSession?.(parsed.session as AgentSession);
    } else if (eventName === "reasoning_delta") {
      handlers.onReasoningDelta?.(String(parsed.delta || ""));
    } else if (eventName === "tool_start") {
      handlers.onToolStart?.({
        tool: String(parsed.tool || ""),
        label: String(parsed.label || ""),
      });
    } else if (eventName === "tool_end" && parsed.trace) {
      handlers.onToolEnd?.(parsed.trace as AgentToolTrace);
    } else if (eventName === "text_delta") {
      handlers.onTextDelta?.(String(parsed.delta || ""));
    } else if (eventName === "text_reset") {
      handlers.onTextReset?.();
    } else if (eventName === "done" && parsed.session) {
      finalSession = parsed.session as AgentSession;
      handlers.onDone?.(finalSession);
    } else if (eventName === "error") {
      streamError = String(parsed.detail || "智能体流式响应出错");
      handlers.onError?.(streamError);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let splitIdx = buffer.search(/\r?\n\r?\n/);
    while (splitIdx !== -1) {
      const frame = buffer.slice(0, splitIdx);
      const sepMatch = buffer.slice(splitIdx).match(/^\r?\n\r?\n/);
      buffer = buffer.slice(splitIdx + (sepMatch ? sepMatch[0].length : 2));
      if (frame.trim()) dispatchFrame(frame);
      splitIdx = buffer.search(/\r?\n\r?\n/);
    }
  }
  if (buffer.trim()) dispatchFrame(buffer);
  if (streamError) {
    throw new Error(streamError);
  }
  return finalSession;
}

async function requestSSE(
  path: string,
  body: unknown,
  handlers: AgentStreamHandlers,
  signal?: AbortSignal,
): Promise<AgentSession | null> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify(body),
    signal,
  });
  return consumeSSE(res, handlers);
}

async function subscribeSSE(
  path: string,
  handlers: AgentStreamHandlers,
  signal?: AbortSignal,
): Promise<AgentSession | null> {
  const res = await fetch(`${BASE}${path}`, {
    method: "GET",
    credentials: "include",
    headers: {
      Accept: "text/event-stream",
    },
    signal,
  });
  return consumeSSE(res, handlers);
}

export const api = {
  // Auth
  me: () => request<AuthStatus>("/auth/me"),
  login: (username: string, password: string) =>
    request<AuthStatus>("/auth/login", { method: "POST", body: JSON.stringify({ username, password }) }),
  logout: () => request<{ ok: boolean }>("/auth/logout", { method: "POST" }),

  // System Telemetry & Live Model Discovery
  systemStatus: () => request<SystemStatus>("/system/status"),
  getModels: () => request<ModelCatalog>("/models"),
  syncModels: () => request<ModelCatalog>("/models/sync", { method: "POST" }),

  // Per-User Multi-Vendor & Third-Party Relay Providers
  listVendorPresets: () => request<{ presets: VendorPreset[] }>("/user-providers/presets"),
  listUserProviders: () => request<{ providers: UserProvider[] }>("/user-providers"),
  createUserProvider: (payload: {
    vendor: string;
    display_name: string;
    base_url: string;
    api_key: string;
    protocol?: string;
    capability?: string;
    default_model?: string;
    models?: Array<string | { id: string; label?: string; tags?: string[] }>;
    enabled?: boolean;
    is_default?: boolean;
    auto_sync?: boolean;
  }) => request<UserProvider>("/user-providers", { method: "POST", body: JSON.stringify(payload) }),
  updateUserProvider: (
    id: string,
    payload: Partial<{
      display_name: string;
      base_url: string;
      api_key: string;
      protocol: string;
      capability: string;
      default_model: string;
      models: Array<string | { id: string; label?: string; tags?: string[] }>;
      enabled: boolean;
      is_default: boolean;
    }>,
  ) => request<UserProvider>(`/user-providers/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteUserProvider: (id: string) => request<{ ok: boolean }>(`/user-providers/${id}`, { method: "DELETE" }),
  syncUserProvider: (id: string) => request<UserProvider>(`/user-providers/${id}/sync`, { method: "POST" }),
  testUserProvider: (id: string) => request<UserProviderTestResult>(`/user-providers/${id}/test`, { method: "POST" }),

  // Uploads (Audio / Reference Images / Lyrics)
  listUploads: (kind?: string) => request<UploadReference[]>(`/uploads${kind ? `?kind=${kind}` : ""}`),
  uploadFile: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<UploadReference>("/uploads", { method: "POST", body: fd });
  },
  getAudioMeta: (uploadId: string) => request<AudioPreviewMeta>(`/uploads/${uploadId}/audio-meta`),

  // User-Defined Style Profiles
  listStyles: () => request<StyleProfile[]>("/styles"),
  createStyle: (payload: StyleProfileInput) =>
    request<StyleProfile>("/styles", { method: "POST", body: JSON.stringify(payload) }),
  updateStyle: (id: string, payload: Partial<StyleProfileInput>) =>
    request<StyleProfile>(`/styles/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteStyle: (id: string) => request<{ ok: boolean }>(`/styles/${id}`, { method: "DELETE" }),

  // MV Factory Jobs
  listJobs: () => request<MVJob[]>("/jobs"),
  getJob: (id: string) => request<MVJob>(`/jobs/${id}`),
  createJob: (payload: {
    title: string;
    artist: string;
    audio_upload_id: string;
    lyrics_text: string;
    style_profile_id?: string | null;
    custom_style?: StyleProfileInput | null;
    provider_name?: string;
    model_name?: string;
    reasoning_effort?: "low" | "medium" | "high" | "xhigh";
    review_provider_name?: string;
    review_model_name?: string;
    review_reasoning_effort?: "low" | "medium" | "high" | "xhigh";
    image_model_name?: string;
    selected_skills?: string[];
  }) => request<MVJob>("/jobs", { method: "POST", body: JSON.stringify(payload) }),
  retryJob: (id: string) => request<MVJob>(`/jobs/${id}/retry`, { method: "POST" }),
  retriggerRender: (id: string) => request<MVJob>(`/jobs/${id}/render`, { method: "POST" }),
  cancelJob: (id: string) => request<MVJob>(`/jobs/${id}/cancel`, { method: "POST" }),
  deleteJob: (id: string) => request<{ ok: boolean }>(`/jobs/${id}`, { method: "DELETE" }),

  // Reused Image Generation Studio (Text2Img + Img2Img + Multi-Img2Img)
  listImageModels: () => request<{ models: string[] }>("/images/models"),
  listImageSessions: () => request<ImageSession[]>("/images/sessions"),
  listImages: () => request<GeneratedImage[]>("/images"),
  listSessionImages: (sessionId: string) => request<GeneratedImage[]>(`/images/sessions/${sessionId}`),
  generateImage: (payload: {
    prompt: string;
    model: string;
    size: string;
    quality: "low" | "medium" | "high" | "auto";
    output_format: "png" | "jpeg" | "webp";
    session_id?: string | null;
  }) => request<GeneratedImage>("/images/generations", { method: "POST", body: JSON.stringify(payload) }),
  editImage: (payload: {
    prompt: string;
    model: string;
    size: string;
    quality: "low" | "medium" | "high" | "auto";
    output_format: "png" | "jpeg" | "webp";
    source_image_ids: string[];
    session_id?: string | null;
  }) => request<GeneratedImage>("/images/edits", { method: "POST", body: JSON.stringify(payload) }),
  deleteImageSession: (sessionId: string) =>
    request<{ ok: boolean }>(`/images/sessions/${sessionId}`, { method: "DELETE" }),

  // User-Maintainable .skill Catalog
  listSkills: () => request<AgentSkill[]>("/skills"),
  createSkill: (payload: {
    name: string;
    version: string;
    category: string;
    badge?: string;
    description: string;
    body: string;
    enabled: boolean;
  }) => request<AgentSkill>("/skills", { method: "POST", body: JSON.stringify(payload) }),
  importSkill: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<AgentSkill>("/skills/import", { method: "POST", body: fd });
  },
  updateSkill: (
    name: string,
    payload: Partial<{ version: string; category: string; badge: string; description: string; body: string; enabled: boolean }>,
  ) => request<AgentSkill>(`/skills/${encodeURIComponent(name)}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteSkill: (name: string) => request<{ ok: boolean }>(`/skills/${encodeURIComponent(name)}`, { method: "DELETE" }),

  // Interactive Conversational MV Director Agent (detached background SSE + replayable re-attach)
  listAgentSessions: () => request<AgentSession[]>("/agent/sessions"),
  listActiveAgentRuns: () => request<{ runs: AgentActiveRun[] }>("/agent/sessions/active-runs"),
  getAgentSession: (id: string) => request<AgentSession>(`/agent/sessions/${id}`),
  subscribeAgentSessionStream: (
    id: string,
    handlers: AgentStreamHandlers,
    signal?: AbortSignal,
  ) => subscribeSSE(`/agent/sessions/${id}/stream`, handlers, signal),
  createAgentSession: (payload: {
    prompt: string;
    selected_skills: string[];
    audio_upload_id?: string | null;
    lyrics_text?: string;
    aspect_ratio?: "16:9" | "9:16" | "1:1";
    render_mode?: "pure_code" | "hybrid_image";
    provider_name?: string;
    model_name?: string;
    reasoning_effort?: "low" | "medium" | "high" | "xhigh";
    review_provider_name?: string;
    review_model_name?: string;
    image_model_name?: string;
  }) => request<AgentSession>("/agent/sessions", { method: "POST", body: JSON.stringify(payload) }),
  createAgentSessionStream: (
    payload: {
      prompt: string;
      selected_skills: string[];
      audio_upload_id?: string | null;
      lyrics_text?: string;
      aspect_ratio?: "16:9" | "9:16" | "1:1";
      render_mode?: "pure_code" | "hybrid_image";
      provider_name?: string;
      model_name?: string;
      reasoning_effort?: "low" | "medium" | "high" | "xhigh";
      review_provider_name?: string;
      review_model_name?: string;
      image_model_name?: string;
    },
    handlers: AgentStreamHandlers,
    signal?: AbortSignal,
  ) => requestSSE("/agent/sessions/stream", payload, handlers, signal),
  replyAgentSession: (
    id: string,
    payload: {
      content: string;
      selected_skills?: string[];
      audio_upload_id?: string | null;
      lyrics_text?: string;
      provider_name?: string;
      model_name?: string;
      reasoning_effort?: "low" | "medium" | "high" | "xhigh";
    },
  ) => request<AgentSession>(`/agent/sessions/${id}/messages`, { method: "POST", body: JSON.stringify(payload) }),
  replyAgentSessionStream: (
    id: string,
    payload: {
      content: string;
      selected_skills?: string[];
      audio_upload_id?: string | null;
      lyrics_text?: string;
      provider_name?: string;
      model_name?: string;
      reasoning_effort?: "low" | "medium" | "high" | "xhigh";
    },
    handlers: AgentStreamHandlers,
    signal?: AbortSignal,
  ) => requestSSE(`/agent/sessions/${id}/messages/stream`, payload, handlers, signal),
  confirmAgentSession: (
    id: string,
    payload: { audio_upload_id?: string | null; lyrics_text?: string },
  ) => request<{ session: AgentSession; job: MVJob }>(`/agent/sessions/${id}/confirm`, { method: "POST", body: JSON.stringify(payload) }),
  compactAgentSession: (id: string) =>
    request<AgentSession>(`/agent/sessions/${id}/compact`, { method: "POST" }),
  getAgentMemory: () => request<{ facts: string[] }>("/agent/sessions/memory"),
  clearAgentMemory: () => request<{ ok: boolean }>("/agent/sessions/memory", { method: "DELETE" }),
  deleteAgentSession: (id: string) => request<{ ok: boolean }>(`/agent/sessions/${id}`, { method: "DELETE" }),
};
