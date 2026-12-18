import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Cpu,
  Eye,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Music2,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  UploadCloud,
  XCircle,
} from "lucide-react";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ModelPickerPopover } from "@/components/common/ModelPickerPopover";
import { SeedSelect } from "@/components/common/SeedSelect";
import { SkillSlashInput } from "@/components/common/SkillSlashInput";
import { useToast } from "@/components/common/ToastProvider";
import { api, mediaUrl } from "@/lib/api";
import type {
  AgentSkill,
  AudioPreviewMeta,
  ModelCatalog,
  MVJob,
  ReasoningEffort,
  StyleProfile,
  StyleProfileInput,
  UploadReference,
} from "@/lib/types";
import { analyzeLyricsText, validateAudioFile, validateJobForm } from "@/lib/validation";
import { WaveformCanvas } from "./WaveformCanvas";

interface Props {
  jobs: MVJob[];
  focusedJobId?: string | null;
  styles: StyleProfile[];
  skills: AgentSkill[];
  modelCatalog: ModelCatalog | null;
  onCatalogSynced: (catalog: ModelCatalog) => void;
  onRefreshJobs: () => Promise<void>;
  onOpenStyleLab: () => void;
}

const PIPELINE_STEPS = [
  { key: "analyzing_audio", short: "声学" },
  { key: "directing", short: "导演" },
  { key: "generating_images", short: "生图" },
  { key: "coding_scenes", short: "代码" },
  { key: "qa_verifying", short: "审片" },
  { key: "rendering", short: "渲染" },
];

const FILMSTRIP_STATUS_ZH: Record<string, string> = {
  queued: "排队中",
  analyzing_audio: "声学分析",
  directing: "导演分镜",
  planning_storyboard: "导演分镜",
  generating_images: "生成底图",
  generating_assets: "生成底图",
  coding_scenes: "编写代码",
  writing_code: "编写代码",
  qa_verifying: "审片校验",
  rendering: "渲染成片",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
};

const STAGE_RANK: Record<string, number> = {
  queued: 0,
  analyzing_audio: 1,
  directing: 2,
  generating_images: 3,
  coding_scenes: 4,
  qa_verifying: 5,
  rendering: 6,
  completed: 7,
  failed: -1,
  cancelled: -1,
};

const DEFAULT_INLINE_STYLE: StyleProfileInput = {
  name: "蓝白琉璃自由风格",
  description: "",
  visual_prompt:
    "Luminous sapphire glass waves, crisp airy light rays, minimalist kinetic typography, dynamic beat-synced particles",
  negative_prompt: "blurry text, watermark, muddy low contrast",
  render_mode: "hybrid_image",
  aspect_ratio: "16:9",
  fps: 30,
  palette: {
    background: "#0A1026",
    primary: "#2563EB",
    secondary: "#38BDF8",
    accent: "#60A5FA",
    text: "#F8FAFC",
  },
  typography: {
    font_family: "Inter, PingFang SC, Noto Sans SC, sans-serif",
    lyric_style: "",
    title_weight: 800,
    uppercase: false,
  },
  motion_config: {
    beat_reactivity: 0.78,
    camera_motion: 0.64,
    visual_density: 0.7,
    transition_style: "",
    shader_mood: "",
    spectrum_enabled: true,
    particles_enabled: true,
  },
  code_directives: "",
  reference_image_ids: [],
  is_favorite: false,
};

export const FactoryWorkspace: React.FC<Props> = ({
  jobs,
  focusedJobId,
  styles,
  skills,
  modelCatalog,
  onCatalogSynced,
  onRefreshJobs,
  onOpenStyleLab,
}) => {
  const { notify } = useToast();

  // Guided 3-Step Creation Wizard (1: Audio, 2: Style & /skill, 3: Models & Generate)
  const [guideStep, setGuideStep] = useState<1 | 2 | 3>(1);
  const [viewMode, setViewMode] = useState<"preview_draft" | "job">(focusedJobId || jobs.length > 0 ? "job" : "preview_draft");
  const [selectedJobId, setSelectedJobId] = useState<string | null>(focusedJobId || jobs[0]?.id || null);
  const [activeJob, setActiveJob] = useState<MVJob | null>(
    jobs.find((j) => j.id === focusedJobId) || jobs[0] || null,
  );

  useEffect(() => {
    if (focusedJobId) {
      setSelectedJobId(focusedJobId);
      setViewMode("job");
      const found = jobs.find((j) => j.id === focusedJobId);
      if (found) setActiveJob(found);
    }
  }, [focusedJobId, jobs]);
  const [inspectorTab, setInspectorTab] = useState<"video" | "storyboard" | "code" | "logs">("video");
  const [selectedCodeIdx, setSelectedCodeIdx] = useState(0);
  const [copied, setCopied] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [syncingModels, setSyncingModels] = useState(false);

  // Guided Form State
  const [uploadedAudio, setUploadedAudio] = useState<UploadReference | null>(null);
  const [audioPreview, setAudioPreview] = useState<AudioPreviewMeta | null>(null);
  const [uploadingAudio, setUploadingAudio] = useState(false);
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [lyricsText, setLyricsText] = useState("");

  const [selectedStyleId, setSelectedStyleId] = useState<string>("custom_inline");
  const [inlineStyle, setInlineStyle] = useState<StyleProfileInput>(DEFAULT_INLINE_STYLE);
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);

  const [providerName, setProviderName] = useState(modelCatalog?.default_provider || "openai");
  const [modelName, setModelName] = useState(modelCatalog?.default_model || "gpt-6.3-astra");
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>("high");
  const [reviewProvider, setReviewProvider] = useState(modelCatalog?.default_review_provider || "openai");
  const [reviewModel, setReviewModel] = useState(modelCatalog?.default_review_model || "gpt-6.3-astra");
  const [reviewEffort, setReviewEffort] = useState<ReasoningEffort>("medium");
  const [imageModel, setImageModel] = useState(modelCatalog?.default_image_model || "gpt-image-2.6");

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (modelCatalog) {
      if (!modelName) setModelName(modelCatalog.default_model);
      if (!reviewModel) setReviewModel(modelCatalog.default_review_model);
      if (!imageModel) setImageModel(modelCatalog.default_image_model);
    }
  }, [modelCatalog, modelName, reviewModel, imageModel]);

  useEffect(() => {
    if (selectedJobId) {
      const found = jobs.find((j) => j.id === selectedJobId);
      if (found) setActiveJob(found);
    } else if (jobs.length > 0 && viewMode === "job") {
      setSelectedJobId(jobs[0].id);
      setActiveJob(jobs[0]);
    }
  }, [jobs, selectedJobId, viewMode]);

  // Live SSE stream over Redis Pub/Sub
  useEffect(() => {
    if (!selectedJobId || viewMode !== "job") return;
    let closed = false;
    const es = new EventSource(`/api/backend/jobs/${selectedJobId}/stream`, { withCredentials: true });
    es.onmessage = (evt) => {
      if (closed) return;
      try {
        const data = JSON.parse(evt.data);
        setActiveJob((prev) =>
          prev && prev.id === selectedJobId
            ? {
                ...prev,
                status: data.status ?? prev.status,
                stage_progress: data.stage_progress ?? prev.stage_progress,
                current_message: data.current_message ?? prev.current_message,
              }
            : prev,
        );
        if (["completed", "failed", "cancelled", "directing", "coding_scenes", "rendering"].includes(data.status)) {
          void api.getJob(selectedJobId).then((fresh) => {
            if (!closed) setActiveJob(fresh);
          });
          void onRefreshJobs();
        }
      } catch {
        // ignore heartbeat
      }
    };
    return () => {
      closed = true;
      es.close();
    };
  }, [selectedJobId, viewMode, onRefreshJobs]);

  const lyricsInfo = useMemo(() => analyzeLyricsText(lyricsText), [lyricsText]);
  const activeStyleSnapshot = useMemo(() => {
    if (selectedStyleId !== "custom_inline") {
      const found = styles.find((s) => s.id === selectedStyleId);
      if (found) return found;
    }
    return inlineStyle;
  }, [selectedStyleId, styles, inlineStyle]);

  const handleAudioPick = async (file: File) => {
    const err = validateAudioFile(file);
    if (err) {
      setFieldErrors((p) => ({ ...p, audio: err }));
      notify(err, "error");
      return;
    }
    setFieldErrors((p) => {
      const copy = { ...p };
      delete copy.audio;
      return copy;
    });
    setUploadingAudio(true);
    setViewMode("preview_draft");
    try {
      const ref = await api.uploadFile(file);
      setUploadedAudio(ref);
      if (!title.trim()) setTitle(file.name.replace(/\.[^.]+$/, ""));
      try {
        const meta = await api.getAudioMeta(ref.id);
        setAudioPreview(meta);
        notify(`已解析音频 · ${meta.duration_sec}s · ${Math.round(meta.bpm)} BPM`, "success");
      } catch (metaErr) {
        setAudioPreview(null);
        notify(`已上传音频（${(metaErr as Error).message}）`, "info");
      }
    } catch (uploadErr) {
      const msg = (uploadErr as Error).message;
      setFieldErrors((p) => ({ ...p, audio: msg }));
      notify(msg, "error");
    } finally {
      setUploadingAudio(false);
    }
  };

  const handleNextStep = () => {
    if (guideStep === 1) {
      if (!uploadedAudio) {
        setFieldErrors({ audio: "第 1 步请先上传一首歌曲音频" });
        notify("请先上传歌曲音频", "error");
        return;
      }
      if (!title.trim()) {
        setFieldErrors({ title: "请输入歌曲名称" });
        notify("请输入歌曲名称", "error");
        return;
      }
      setFieldErrors({});
      setGuideStep(2);
      setViewMode("preview_draft");
    } else if (guideStep === 2) {
      if (selectedStyleId === "custom_inline" && inlineStyle.visual_prompt.trim().length < 3) {
        setFieldErrors({ "style.visual_prompt": "请输入至少 3 个字符的画面风格描述" });
        notify("请输入画面风格描述", "error");
        return;
      }
      setFieldErrors({});
      setGuideStep(3);
      setViewMode("preview_draft");
    }
  };

  const handleSubmitJob = async () => {
    const errors = validateJobForm({
      title,
      hasAudio: Boolean(uploadedAudio),
      audioDurationSec: audioPreview?.duration_sec,
      lyricsText,
      inlineStyle: selectedStyleId === "custom_inline" ? inlineStyle : null,
    });
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      notify(Object.values(errors)[0], "error");
      if (errors.audio || errors.title) setGuideStep(1);
      else setGuideStep(2);
      return;
    }

    setSubmitting(true);
    try {
      const created = await api.createJob({
        title: title.trim(),
        artist: artist.trim(),
        audio_upload_id: uploadedAudio!.id,
        lyrics_text: lyricsText,
        style_profile_id: selectedStyleId !== "custom_inline" ? selectedStyleId : null,
        custom_style: selectedStyleId === "custom_inline" ? inlineStyle : null,
        provider_name: providerName,
        model_name: modelName,
        reasoning_effort: reasoningEffort,
        review_provider_name: reviewProvider,
        review_model_name: reviewModel,
        review_reasoning_effort: reviewEffort,
        image_model_name: imageModel,
        selected_skills: selectedSkills,
      });
      await onRefreshJobs();
      setSelectedJobId(created.id);
      setActiveJob(created);
      setViewMode("job");
      setInspectorTab("video");
      notify(`《${created.title}》已进入 MV 流水线`, "success");
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSyncModels = async () => {
    setSyncingModels(true);
    try {
      const fresh = await api.syncModels();
      onCatalogSynced(fresh);
      const total = fresh.llm_providers.reduce((a, p) => a + p.models.length, 0) + fresh.image_models.length;
      notify(`已同步 ${total} 个在线模型`, "success");
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setSyncingModels(false);
    }
  };

  const handleRetriggerRender = async (id: string) => {
    try {
      const updated = await api.retriggerRender(id);
      setActiveJob(updated);
      await onRefreshJobs();
      notify("已推送至 Remotion 渲染队列", "success");
    } catch (err) {
      notify((err as Error).message, "error");
    }
  };

  const handleCancelJob = async (id: string) => {
    try {
      const updated = await api.cancelJob(id);
      setActiveJob(updated);
      await onRefreshJobs();
      notify("已取消当前任务", "info");
    } catch (err) {
      notify((err as Error).message, "error");
    }
  };

  const confirmDelete = async () => {
    if (!pendingDeleteId) return;
    const id = pendingDeleteId;
    setPendingDeleteId(null);
    await api.deleteJob(id);
    if (selectedJobId === id) {
      setSelectedJobId(null);
      setActiveJob(null);
      setViewMode("preview_draft");
    }
    await onRefreshJobs();
    notify("已移除该视频记录", "info");
  };

  const encodeModel = (p: string, m: string) => `${p}::${m}`;
  const decodeModel = (raw: string): [string, string] => {
    const idx = raw.indexOf("::");
    return idx >= 0 ? [raw.slice(0, idx), raw.slice(idx + 2)] : ["openai", raw];
  };

  const stageRank = STAGE_RANK[activeJob?.status ?? "queued"] ?? 0;
  const isJobRunning = Boolean(activeJob && !["completed", "failed", "cancelled"].includes(activeJob.status));
  const llmProviders = modelCatalog?.llm_providers || [];
  const imageModels = modelCatalog?.image_models || [];

  return (
    <div className="space-y-4 seed-step-in">
      <ConfirmDialog
        open={Boolean(pendingDeleteId)}
        title="删除这条 MV 视频记录？"
        description="删除后无法恢复该任务的日志与记录。"
        confirmLabel="删除"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPendingDeleteId(null)}
      />

      {/* Main Split Video Studio Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT: Compact Step-by-Step Guided Creator Card (lg:col-span-5) */}
        <section className="lg:col-span-5 relative z-20 seed-panel rounded-2xl p-4 space-y-3.5">
          {/* Compact 3-Step Pill Stepper */}
          <div className="flex items-center justify-between gap-1.5 bg-blue-50/70 p-1 rounded-xl border border-blue-100/80">
            {[
              { id: 1 as const, label: "1. 音频", done: Boolean(uploadedAudio && title.trim()) },
              { id: 2 as const, label: "2. 风格 & /skill", done: guideStep > 2 },
              { id: 3 as const, label: "3. 模型 & 生成", done: false },
            ].map((s) => {
              const active = guideStep === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setGuideStep(s.id);
                    setViewMode("preview_draft");
                  }}
                  className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 transition-all ${
                    active
                      ? "bg-white text-seed-blue shadow-seed-sm border border-blue-100"
                      : s.done
                        ? "text-emerald-600 hover:bg-white/60"
                        : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  {s.done && !active ? <Check className="w-3 h-3" /> : null}
                  <span>{s.label}</span>
                </button>
              );
            })}
          </div>

          {/* STEP 1: Audio & Lyrics */}
          {guideStep === 1 ? (
            <div key="step1" className="space-y-3 seed-step-in">
              <label className="block cursor-pointer">
                <div
                  className={`rounded-xl border border-dashed px-4 py-4 text-center transition-all ${
                    fieldErrors.audio
                      ? "border-rose-300 bg-rose-50/50"
                      : uploadedAudio
                        ? "border-blue-300 bg-blue-50/45"
                        : "border-blue-200 hover:border-seed-blue bg-blue-50/30 hover:bg-blue-50/60"
                  }`}
                >
                  <input
                    type="file"
                    accept=".wav,.mp3,.flac,.m4a,.ogg,.aac,audio/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleAudioPick(f);
                      e.currentTarget.value = "";
                    }}
                  />
                  {uploadingAudio ? (
                    <div className="flex items-center justify-center gap-2 py-2 text-xs text-seed-blue">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      正在解析波形与 BPM...
                    </div>
                  ) : uploadedAudio ? (
                    <div className="flex items-center justify-between gap-2 text-left">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-seed-blue to-seed-sky flex items-center justify-center text-white shrink-0">
                          <Music2 className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-800 truncate">{uploadedAudio.filename}</div>
                          <div className="text-[10px] font-mono text-slate-500">
                            {(uploadedAudio.size_bytes / 1024 / 1024).toFixed(2)} MB
                            {audioPreview ? ` · ${audioPreview.duration_sec}s · ${Math.round(audioPreview.bpm)} BPM` : ""}
                          </div>
                        </div>
                      </div>
                      <span className="text-[10px] font-medium text-seed-blue shrink-0 px-2 py-0.5 rounded-full bg-white border border-blue-100">
                        替换
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-1 py-1">
                      <div className="w-8 h-8 rounded-full bg-blue-100/80 text-seed-blue flex items-center justify-center mx-auto">
                        <UploadCloud className="w-4 h-4" />
                      </div>
                      <div className="text-xs font-medium text-slate-700">点击导入歌曲音频</div>
                      <div className="text-[10px] text-slate-400">支持 WAV / MP3 / FLAC / M4A · 自动解析节拍与波形</div>
                    </div>
                  )}
                </div>
                {fieldErrors.audio ? (
                  <p className="text-[11px] text-rose-500 mt-1 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3" />
                    {fieldErrors.audio}
                  </p>
                ) : null}
              </label>

              {uploadedAudio && audioPreview ? (
                <WaveformCanvas
                  peaks={audioPreview.waveform_peaks}
                  durationSec={audioPreview.duration_sec}
                  bpm={audioPreview.bpm}
                  compact
                />
              ) : null}

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] font-medium text-slate-600 mb-1 block">歌曲名称 *</label>
                  <input
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      if (fieldErrors.title) setFieldErrors((p) => ({ ...p, title: "" }));
                    }}
                    placeholder="例如：Midnight Sky"
                    className={`seed-input w-full rounded-xl px-3 py-1.5 text-xs ${fieldErrors.title ? "border-rose-400" : ""}`}
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-600 mb-1 block">音乐人 / 歌手</label>
                  <input
                    value={artist}
                    onChange={(e) => setArtist(e.target.value)}
                    placeholder="选填"
                    className="seed-input w-full rounded-xl px-3 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-medium text-slate-600">歌词（LRC 时间轴或纯文本）</label>
                  <span className="text-[10px] font-mono text-slate-400">
                    {lyricsInfo.mode === "lrc"
                      ? `✓ LRC · ${lyricsInfo.lineCount} 句`
                      : lyricsInfo.mode === "plain"
                        ? `自动对齐 · ${lyricsInfo.lineCount} 句`
                        : "可选"}
                  </span>
                </div>
                <textarea
                  rows={4}
                  value={lyricsText}
                  onChange={(e) => setLyricsText(e.target.value)}
                  placeholder={"[00:01.00] 蓝色光束穿透晴空\n[00:04.50] 旋律与代码同频跃动"}
                  className="seed-input w-full rounded-xl px-3 py-2 text-xs font-mono leading-relaxed resize-none"
                />
                {lyricsInfo.warnings.length > 0 ? (
                  <p className="text-[10px] text-amber-600 mt-1">{lyricsInfo.warnings[0]}</p>
                ) : null}
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={handleNextStep}
                  className="seed-btn px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  下一步：风格与 /skill
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ) : null}

          {/* STEP 2: Custom Style & /skill Slash Invocation */}
          {guideStep === 2 ? (
            <div key="step2" className="space-y-3 seed-step-in">
              {/* Compact Style Pills */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-600">风格基底</span>
                  <button
                    type="button"
                    onClick={onOpenStyleLab}
                    className="text-[10px] text-seed-blue hover:underline"
                  >
                    去风格库精细编辑 →
                  </button>
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  <button
                    type="button"
                    onClick={() => setSelectedStyleId("custom_inline")}
                    className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
                      selectedStyleId === "custom_inline"
                        ? "bg-seed-blue text-white border-seed-blue shadow-seed-sm"
                        : "bg-white text-slate-600 border-blue-100 hover:border-blue-300"
                    }`}
                  >
                    ✦ 自由定义
                  </button>
                  {styles.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSelectedStyleId(s.id)}
                      className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-medium border flex items-center gap-1.5 transition ${
                        selectedStyleId === s.id
                          ? "bg-blue-50 text-seed-blue border-seed-blue"
                          : "bg-white text-slate-600 border-blue-100 hover:border-blue-300"
                      }`}
                    >
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: s.palette.primary }} />
                      {s.name}
                    </button>
                  ))}
                </div>
              </div>

              {/* Seedance /skill Slash Command Input */}
              <SkillSlashInput
                value={
                  selectedStyleId === "custom_inline"
                    ? inlineStyle.visual_prompt
                    : styles.find((s) => s.id === selectedStyleId)?.visual_prompt || ""
                }
                onChange={(val) => {
                  if (selectedStyleId !== "custom_inline") {
                    const base = styles.find((s) => s.id === selectedStyleId);
                    if (base) {
                      setInlineStyle({
                        ...base,
                        visual_prompt: val,
                      });
                    }
                    setSelectedStyleId("custom_inline");
                  } else {
                    setInlineStyle({ ...inlineStyle, visual_prompt: val });
                  }
                }}
                skills={skills}
                selectedSkills={selectedSkills}
                onSelectedSkillsChange={setSelectedSkills}
                error={fieldErrors["style.visual_prompt"]}
              />

              {/* Compact 5-Color Dots + Typography + Beat Slider */}
              <div className="rounded-xl bg-blue-50/45 border border-blue-100/80 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-600">色板微调</span>
                  <div className="flex items-center gap-1.5">
                    {(["background", "primary", "secondary", "accent", "text"] as const).map((k) => (
                      <label
                        key={k}
                        title={k}
                        className="w-5 h-5 rounded-full overflow-hidden border border-white shadow-sm ring-1 ring-blue-200 cursor-pointer hover:scale-110 transition-transform"
                      >
                        <input
                          type="color"
                          value={inlineStyle.palette[k]}
                          onChange={(e) => {
                            setSelectedStyleId("custom_inline");
                            setInlineStyle({
                              ...inlineStyle,
                              palette: { ...inlineStyle.palette, [k]: e.target.value.toUpperCase() },
                            });
                          }}
                          className="w-8 h-8 -m-1.5 cursor-pointer border-0"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <div className="flex justify-between text-[10px] text-slate-500 mb-1">
                      <span>节拍律动强度</span>
                      <span className="font-mono text-seed-blue">
                        {Math.round(inlineStyle.motion_config.beat_reactivity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={inlineStyle.motion_config.beat_reactivity}
                      onChange={(e) => {
                        setSelectedStyleId("custom_inline");
                        setInlineStyle({
                          ...inlineStyle,
                          motion_config: { ...inlineStyle.motion_config, beat_reactivity: Number(e.target.value) },
                        });
                      }}
                      className="w-full accent-blue-600 h-1.5"
                    />
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 mb-1">歌词排版动效（留空由 AI 原创推理）</div>
                    <input
                      value={inlineStyle.typography.lyric_style}
                      onChange={(e) => {
                        setSelectedStyleId("custom_inline");
                        setInlineStyle({
                          ...inlineStyle,
                          typography: {
                            ...inlineStyle.typography,
                            lyric_style: e.target.value,
                          },
                        });
                      }}
                      placeholder="留空由 AI 按歌曲情绪推理，或自由输入想法..."
                      className="seed-input w-full rounded-xl px-2.5 py-1.5 text-[11.5px]"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => setGuideStep(1)}
                  className="seed-btn-ghost px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  上一步
                </button>
                <button
                  type="button"
                  onClick={handleNextStep}
                  className="seed-btn px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  下一步：模型与规格
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ) : null}

          {/* STEP 3: Video Specs, All 18 Switchable Models & Generate CTA */}
          {guideStep === 3 ? (
            <div key="step3" className="space-y-3 seed-step-in">
              {/* Compact Aspect / Mode / FPS pills */}
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl bg-blue-50/50 border border-blue-100 p-2 space-y-1">
                  <div className="text-[10px] text-slate-500">画幅比例</div>
                  <div className="flex gap-1">
                    {(["16:9", "9:16", "1:1"] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => {
                          setSelectedStyleId("custom_inline");
                          setInlineStyle({ ...inlineStyle, aspect_ratio: r });
                        }}
                        className={`flex-1 py-1 rounded-lg text-[10px] font-mono transition ${
                          activeStyleSnapshot.aspect_ratio === r
                            ? "bg-seed-blue text-white shadow-sm"
                            : "bg-white text-slate-600 hover:text-seed-blue"
                        }`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl bg-blue-50/50 border border-blue-100 p-2 space-y-1">
                  <div className="text-[10px] text-slate-500">视觉引擎</div>
                  <div className="flex gap-1">
                    {(
                      [
                        ["hybrid_image", "混合"],
                        ["pure_code", "纯码"],
                      ] as const
                    ).map(([m, lbl]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setSelectedStyleId("custom_inline");
                          setInlineStyle({ ...inlineStyle, render_mode: m });
                        }}
                        className={`flex-1 py-1 rounded-lg text-[10px] font-medium transition ${
                          activeStyleSnapshot.render_mode === m
                            ? "bg-seed-blue text-white shadow-sm"
                            : "bg-white text-slate-600 hover:text-seed-blue"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl bg-blue-50/50 border border-blue-100 p-2 space-y-1">
                  <div className="text-[10px] text-slate-500">帧率 FPS</div>
                  <div className="flex gap-1">
                    {([24, 30, 60] as const).map((fps) => (
                      <button
                        key={fps}
                        type="button"
                        onClick={() => {
                          setSelectedStyleId("custom_inline");
                          setInlineStyle({ ...inlineStyle, fps });
                        }}
                        className={`flex-1 py-1 rounded-lg text-[10px] font-mono transition ${
                          activeStyleSnapshot.fps === fps
                            ? "bg-seed-blue text-white shadow-sm"
                            : "bg-white text-slate-600 hover:text-seed-blue"
                        }`}
                      >
                        {fps}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Compact Multi-Model Switcher (Custom Styled Popover — Zero Overflow, Pure-Code Hides Image Model) */}
              <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5 space-y-2.5 shadow-[0_2px_10px_-6px_rgba(15,23,42,0.06)]">
                <div className="flex items-center justify-between">
                  <span className="text-[11.5px] font-semibold text-slate-800 flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-sky-600" />
                    切换在线模型
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleSyncModels()}
                    disabled={syncingModels}
                    className="inline-flex items-center gap-1 text-[10.5px] font-medium text-sky-600 hover:text-sky-700 transition"
                  >
                    <RefreshCw className={`w-3 h-3 ${syncingModels ? "animate-spin" : ""}`} />
                    同步最新
                  </button>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-[11px] text-slate-500 w-14 shrink-0">导演/代码</span>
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
                      compact
                      className="flex-1 min-w-0"
                    />
                  </div>

                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-[11px] text-slate-500 w-14 shrink-0 flex items-center gap-1">
                      <Eye className="w-3 h-3 text-sky-500" />
                      审片
                    </span>
                    <ModelPickerPopover
                      kind="llm"
                      catalog={modelCatalog}
                      provider={reviewProvider}
                      model={reviewModel}
                      reasoningEffort={reviewEffort}
                      onChange={(p, m, eff) => {
                        setReviewProvider(p);
                        setReviewModel(m);
                        if (eff) setReviewEffort(eff);
                      }}
                      onSync={handleSyncModels}
                      compact
                      className="flex-1 min-w-0"
                    />
                  </div>

                  {activeStyleSnapshot.render_mode === "hybrid_image" ? (
                    <div className="flex items-center gap-2.5 min-w-0 seed-pop-in">
                      <span className="text-[11px] text-slate-500 w-14 shrink-0 flex items-center gap-1">
                        <ImageIcon className="w-3 h-3 text-indigo-500" />
                        生图
                      </span>
                      <ModelPickerPopover
                        kind="image"
                        catalog={modelCatalog}
                        model={imageModel}
                        onChange={setImageModel}
                        onSync={handleSyncModels}
                        compact
                        className="flex-1 min-w-0"
                      />
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-sky-50/70 border border-sky-100 text-[11px] text-sky-700 seed-pop-in">
                      <Code2 className="w-3.5 h-3.5 shrink-0" />
                      <span>纯代码渲染引擎已启用，全流程由代码驱动，无需调用生图模型</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Compact Summary Chips */}
              <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-slate-500">
                <span className="px-2 py-0.5 rounded-full bg-blue-50 text-seed-blue border border-blue-100">
                  ♪ {title || "未命名"}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                  {activeStyleSnapshot.aspect_ratio} · {activeStyleSnapshot.fps}fps
                </span>
                {selectedSkills.length > 0 ? (
                  <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-100">
                    /skill ×{selectedSkills.length}
                  </span>
                ) : null}
              </div>

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => setGuideStep(2)}
                  className="seed-btn-ghost px-4 py-2 rounded-full text-xs font-medium inline-flex items-center gap-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  上一步
                </button>
                <button
                  type="button"
                  disabled={submitting || !uploadedAudio}
                  onClick={() => void handleSubmitJob()}
                  className="seed-btn px-6 py-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  {submitting ? "正在入队..." : "立即生成 MV 视频"}
                </button>
              </div>
            </div>
          ) : null}
        </section>

        {/* RIGHT: Prominent Seedance Video Viewport + Compact Inspector (lg:col-span-7) */}
        <section className="lg:col-span-7 space-y-3.5">
          {/* Hero 16:9 Video Canvas */}
          <div className="seed-panel rounded-2xl p-3 space-y-3">
            {viewMode === "job" && activeJob ? (
              <>
                {/* Top compact title bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-sm font-semibold text-slate-900 truncate">{activeJob.title}</span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-blue-50 text-seed-blue border border-blue-100">
                      {activeJob.model_name || activeJob.provider_name}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      {activeJob.style_snapshot?.aspect_ratio || "16:9"} · {activeJob.style_snapshot?.fps || 30}fps
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isJobRunning ? (
                      <button
                        onClick={() => void handleCancelJob(activeJob.id)}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 inline-flex items-center gap-1 transition"
                      >
                        <Square className="w-3 h-3" />
                        取消
                      </button>
                    ) : null}
                    <button
                      onClick={() => void handleRetriggerRender(activeJob.id)}
                      className="seed-btn-ghost px-2.5 py-1 rounded-lg text-[11px] font-medium inline-flex items-center gap-1"
                    >
                      <RefreshCw className="w-3 h-3 text-seed-blue" />
                      推送渲染
                    </button>
                    <button
                      onClick={() => {
                        setViewMode("preview_draft");
                        setGuideStep(1);
                      }}
                      className="seed-btn px-2.5 py-1 rounded-lg text-[11px] font-medium inline-flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      新建
                    </button>
                  </div>
                </div>

                {/* Video Stage Area */}
                <div className="relative aspect-video rounded-xl overflow-hidden border border-blue-100 bg-gradient-to-br from-[#EEF5FF] via-white to-[#E0F2FE] flex flex-col items-center justify-center">
                  {activeJob.output_video_url ? (
                    <video
                      src={mediaUrl(activeJob.output_video_url)}
                      controls
                      className="w-full h-full object-contain bg-slate-950"
                    />
                  ) : isJobRunning ? (
                    /* Seedance Blue-White Animated Generation Stage */
                    <div className="relative flex flex-col items-center justify-center text-center p-6 space-y-3">
                      <span className="inline-flex items-center gap-1.5 text-[10.5px] font-medium text-emerald-700 bg-white/90 border border-emerald-200/80 px-2.5 py-0.5 rounded-full shadow-xs">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        后台队列渲染中 · 离开页面不会取消
                      </span>
                      <div className="relative w-14 h-14 flex items-center justify-center">
                        <span className="absolute inset-0 rounded-full border-2 border-blue-400/50 seed-ripple" />
                        <span
                          className="absolute inset-0 rounded-full border-2 border-sky-400/40 seed-ripple"
                          style={{ animationDelay: "0.9s" }}
                        />
                        <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-seed-blue to-seed-sky flex items-center justify-center text-white shadow-seed-btn">
                          <Loader2 className="w-5 h-5 animate-spin" />
                        </div>
                      </div>
                      <div className="max-w-sm px-2">
                        <div className="text-lg font-semibold font-mono text-seed-blue">{activeJob.stage_progress}%</div>
                        <div className="text-xs text-slate-600 mt-0.5 break-words">{activeJob.current_message}</div>
                      </div>
                      <div className="w-56 h-1.5 rounded-full bg-blue-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-seed-blue to-seed-sky seed-progress-beam transition-all duration-500"
                          style={{ width: `${Math.max(8, activeJob.stage_progress)}%` }}
                        />
                      </div>
                    </div>
                  ) : (
                    /* Completed Code-Ready Preview Stage */
                    <div className="relative w-full h-full flex flex-col items-center justify-center p-6 text-center space-y-3 seed-dot-grid">
                      <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-seed-blue to-seed-sky flex items-center justify-center text-white shadow-seed-btn">
                        <Play className="w-5 h-5 ml-0.5" />
                      </div>
                      <div className="space-y-1">
                        <div className="text-sm font-semibold text-slate-800">
                          {activeJob.status === "failed"
                            ? "流水线执行异常"
                            : activeJob.generated_code_files?.length
                              ? `已生成 ${activeJob.generated_code_files.length} 个隔离 Remotion TSX 模块`
                              : activeJob.current_message}
                        </div>
                        <p className="text-[11px] text-slate-500 max-w-md">{activeJob.current_message}</p>
                      </div>
                      {activeJob.audio_url ? (
                        <audio src={mediaUrl(activeJob.audio_url)} controls className="h-8 max-w-xs w-full" />
                      ) : null}
                    </div>
                  )}

                  {/* Floating 6-Stage Mini Pill Overlay */}
                  <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-1 bg-white/88 backdrop-blur-md rounded-xl px-2 py-1.5 border border-blue-100/90 shadow-sm">
                    {PIPELINE_STEPS.map((st, idx) => {
                      const rank = idx + 1;
                      const skipped = st.key === "generating_images" && activeJob.style_snapshot?.render_mode === "pure_code";
                      const done = !skipped && stageRank > rank;
                      const curr = !skipped && stageRank === rank;
                      return (
                        <div
                          key={st.key}
                          className={`flex-1 flex items-center justify-center gap-1 py-0.5 rounded-lg text-[10px] font-medium transition ${
                            skipped
                              ? "text-slate-300 line-through"
                              : done
                                ? "text-emerald-600 bg-emerald-50/80"
                                : curr
                                  ? "text-seed-blue bg-blue-50 font-semibold"
                                  : "text-slate-400"
                          }`}
                        >
                          {done ? <CheckCircle2 className="w-2.5 h-2.5" /> : null}
                          {curr ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : null}
                          <span>{st.short}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Skills Used Chips */}
                {activeJob.skills_used && activeJob.skills_used.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 px-1">
                    <BookOpen className="w-3 h-3 text-seed-blue" />
                    <span className="text-[10px] text-slate-500">已加载 Skills:</span>
                    {activeJob.skills_used.map((su, i) => (
                      <span
                        key={`${su.agent}-${su.skill}-${i}`}
                        className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-blue-50 text-seed-blue border border-blue-100"
                      >
                        /{su.skill}
                      </span>
                    ))}
                  </div>
                ) : null}

                {/* Compact Artifact Sub-tabs */}
                <div className="border-t border-blue-100/70 pt-2.5 space-y-2.5">
                  <div className="flex items-center gap-1">
                    {[
                      { id: "video", label: "波形与审片", icon: Film },
                      { id: "storyboard", label: `分镜 (${activeJob.storyboard?.scenes?.length || 0})`, icon: Layers },
                      { id: "code", label: `TSX 代码 (${activeJob.generated_code_files?.length || 0})`, icon: Code2 },
                      { id: "logs", label: "日志", icon: Terminal },
                    ].map((t) => {
                      const Icon = t.icon;
                      const active = inspectorTab === t.id;
                      return (
                        <button
                          key={t.id}
                          onClick={() => setInspectorTab(t.id as typeof inspectorTab)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 transition ${
                            active ? "bg-blue-50 text-seed-blue border border-blue-100" : "text-slate-500 hover:text-slate-800"
                          }`}
                        >
                          <Icon className="w-3 h-3" />
                          {t.label}
                        </button>
                      );
                    })}
                  </div>

                  {inspectorTab === "video" ? (
                    <div className="space-y-2.5">
                      <WaveformCanvas
                        peaks={activeJob.audio_blueprint?.waveform_peaks || []}
                        durationSec={activeJob.audio_blueprint?.duration_sec}
                        bpm={activeJob.audio_blueprint?.bpm}
                        sections={activeJob.audio_blueprint?.sections || []}
                      />
                      {activeJob.preview_still_urls?.length > 0 ? (
                        <div className="grid grid-cols-3 gap-2">
                          {activeJob.preview_still_urls.map((u, i) => (
                            <img
                              key={i}
                              src={mediaUrl(u)}
                              alt={`QA ${i + 1}`}
                              className="rounded-lg border border-blue-100 aspect-video object-cover w-full"
                            />
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {inspectorTab === "storyboard" ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-1">
                      {(activeJob.storyboard?.scenes || []).map((sc) => (
                        <div key={sc.scene_id} className="seed-card rounded-xl p-2.5 space-y-1 min-w-0">
                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono min-w-0">
                            <span className="font-semibold text-slate-800 flex items-center gap-1.5 min-w-0 truncate">
                              <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: sc.accent_color }} />
                              <span className="truncate">{sc.scene_id} · {sc.section_label}</span>
                            </span>
                            <span className="text-slate-400 shrink-0">
                              {sc.start_sec.toFixed(1)}s-{sc.end_sec.toFixed(1)}s
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 line-clamp-2 break-words">{sc.visual_concept}</p>
                          <div className="flex gap-1 text-[9px] font-mono">
                            <span className="px-1.5 py-0.5 rounded bg-blue-50 text-seed-blue">{sc.background_mode}</span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{sc.camera_motion}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {inspectorTab === "code" ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-1">
                          {(activeJob.generated_code_files || []).map((f, idx) => (
                            <button
                              key={f.filename}
                              onClick={() => setSelectedCodeIdx(idx)}
                              className={`px-2 py-0.5 rounded-md text-[10px] font-mono transition ${
                                selectedCodeIdx === idx
                                  ? "bg-seed-blue text-white"
                                  : "bg-slate-100 text-slate-600 hover:bg-blue-50"
                              }`}
                            >
                              {f.filename}
                            </button>
                          ))}
                        </div>
                        <button
                          onClick={() => {
                            const f = activeJob.generated_code_files?.[selectedCodeIdx];
                            if (!f) return;
                            void navigator.clipboard.writeText(f.code);
                            setCopied(true);
                            notify(`已复制 ${f.filename}`, "success");
                            setTimeout(() => setCopied(false), 1400);
                          }}
                          className="seed-btn-ghost px-2 py-0.5 rounded-md text-[10px] inline-flex items-center gap-1"
                        >
                          <Copy className="w-3 h-3" />
                          {copied ? "已复制" : "复制"}
                        </button>
                      </div>
                      <pre className="rounded-xl bg-slate-950 text-sky-100 p-3 text-[11px] font-mono overflow-x-auto max-h-60 leading-relaxed">
                        {activeJob.generated_code_files?.[selectedCodeIdx]?.code || "// 等待代码生成..."}
                      </pre>
                    </div>
                  ) : null}

                  {inspectorTab === "logs" ? (
                    <div className="rounded-xl bg-slate-50 border border-blue-100 p-3 font-mono text-[11px] space-y-1.5 max-h-56 overflow-y-auto">
                      {(activeJob.stage_logs || []).map((l, idx) => (
                        <div key={idx} className="flex gap-2">
                          <span className="text-slate-400 shrink-0">{l.ts.slice(11, 19)}</span>
                          <span className="text-seed-blue shrink-0">[{l.stage}]</span>
                          <span className="text-slate-700">{l.message}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              </>
            ) : (
              /* Live Seedance-Style Interactive Draft Preview Stage */
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-seed-blue" />
                    MV 视觉实时预演舞台 · 第 {guideStep} / 3 步
                  </span>
                  <span className="text-[10px] font-mono text-slate-400">
                    {activeStyleSnapshot.aspect_ratio} · {activeStyleSnapshot.fps}fps · {modelName}
                  </span>
                </div>

                <div className="relative aspect-video rounded-xl overflow-hidden border border-blue-100 bg-gradient-to-br from-[#F0F7FF] via-white to-[#E0F2FE] flex flex-col items-center justify-center p-6 text-center seed-dot-grid">
                  {/* Soft orbiting sapphire rings */}
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="w-56 h-56 rounded-full border border-blue-300/35 seed-ripple" />
                    <div
                      className="w-56 h-56 rounded-full border border-sky-300/35 seed-ripple absolute"
                      style={{ animationDelay: "1.1s" }}
                    />
                  </div>

                  {/* Miniature Aspect Frame Preview */}
                  <div
                    className={`relative z-10 rounded-xl shadow-seed-md border border-white/80 flex flex-col items-center justify-between p-4 transition-all duration-300 ${
                      activeStyleSnapshot.aspect_ratio === "9:16"
                        ? "w-36 h-56"
                        : activeStyleSnapshot.aspect_ratio === "1:1"
                          ? "w-48 h-48"
                          : "w-[82%] h-[78%]"
                    }`}
                    style={{
                      backgroundColor: activeStyleSnapshot.palette.background,
                      backgroundImage: `radial-gradient(circle at 25% 25%, ${activeStyleSnapshot.palette.primary}66 0%, transparent 56%), radial-gradient(circle at 78% 75%, ${activeStyleSnapshot.palette.secondary}55 0%, transparent 56%)`,
                    }}
                  >
                    <div className="w-full flex items-center justify-between text-[9px] font-mono text-white/75">
                      <span>{activeStyleSnapshot.render_mode === "hybrid_image" ? "CODE + AI IMAGE" : "PURE CODE"}</span>
                      <span>{audioPreview ? `${Math.round(audioPreview.bpm)} BPM` : "READY"}</span>
                    </div>

                    <div className="space-y-1 px-2">
                      <div
                        className="text-base sm:text-xl font-bold tracking-tight line-clamp-2 break-words max-w-full"
                        style={{
                          color: activeStyleSnapshot.palette.text,
                          textShadow: `0 4px 20px ${activeStyleSnapshot.palette.primary}`,
                        }}
                      >
                        {title || "你的下一首 AI 音乐视频"}
                      </div>
                      <div className="text-[10px] text-white/70 line-clamp-1">
                        {lyricsText.split(/\r?\n/).find((l) => l.trim())?.replace(/\[[^\]]+\]/g, "") ||
                          activeStyleSnapshot.visual_prompt.slice(0, 48)}
                      </div>
                    </div>

                    {/* Animated Mini Equalizer */}
                    <div className="flex items-end gap-1 h-5">
                      {Array.from({ length: 18 }).map((_, i) => (
                        <span
                          key={i}
                          className="w-1 h-full rounded-full seed-eq-bar"
                          style={{
                            background: `linear-gradient(180deg, ${activeStyleSnapshot.palette.accent}, ${activeStyleSnapshot.palette.secondary})`,
                            animationDelay: `${(i % 6) * 120}ms`,
                          }}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Compact Horizontal History Filmstrip */}
          <div className="seed-panel rounded-2xl p-3 space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold text-slate-700">
                视频作品记录 ({jobs.length})
              </span>
              <button
                onClick={() => void onRefreshJobs()}
                className="p-1 rounded-lg text-slate-400 hover:text-seed-blue hover:bg-blue-50 transition"
                title="刷新列表"
              >
                <RefreshCw className="w-3 h-3" />
              </button>
            </div>

            {jobs.length === 0 ? (
              <div className="text-center py-4 text-[11px] text-slate-400">
                按左侧 3 步引导生成你的第一支 AI 代码 MV，成片与历史将在此横向排列
              </div>
            ) : (
              <div className="flex gap-2 overflow-x-auto pb-1">
                {jobs.map((job) => {
                  const selected = viewMode === "job" && selectedJobId === job.id;
                  const running = !["completed", "failed", "cancelled"].includes(job.status);
                  return (
                    <div
                      key={job.id}
                      onClick={() => {
                        setSelectedJobId(job.id);
                        setActiveJob(job);
                        setViewMode("job");
                        setSelectedCodeIdx(0);
                      }}
                      className={`group shrink-0 w-44 rounded-xl p-2.5 cursor-pointer border transition-all ${
                        selected
                          ? "bg-blue-50/80 border-seed-blue shadow-seed-sm"
                          : "bg-white border-blue-100 hover:border-blue-300"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5 min-w-0">
                        <div title={job.title} className="text-xs font-semibold text-slate-800 truncate flex-1 min-w-0">
                          {job.title}
                        </div>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setPendingDeleteId(job.id);
                          }}
                          className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-rose-500 transition shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-1 text-[10px]">
                        <span
                          className={`inline-flex items-center gap-1 truncate ${
                            job.status === "completed"
                              ? "text-emerald-600"
                              : job.status === "failed" || job.status === "cancelled"
                                ? "text-rose-500"
                                : "text-seed-blue"
                          }`}
                        >
                          {running ? <Loader2 className="w-2.5 h-2.5 animate-spin shrink-0" /> : null}
                          {job.status === "completed" ? <CheckCircle2 className="w-2.5 h-2.5 shrink-0" /> : null}
                          {job.status === "failed" || job.status === "cancelled" ? <XCircle className="w-2.5 h-2.5 shrink-0" /> : null}
                          <span className="truncate">{FILMSTRIP_STATUS_ZH[job.status] || job.status}</span>
                        </span>
                        <span className="text-slate-400 font-mono shrink-0">{job.stage_progress}%</span>
                      </div>
                      <div className="mt-1.5 h-1 rounded-full bg-blue-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-seed-blue to-seed-sky transition-all"
                          style={{ width: `${Math.max(6, job.stage_progress)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
