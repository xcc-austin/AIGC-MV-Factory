import React, { useMemo, useState } from "react";
import { Check, Palette, Plus, Save, Search, Sparkles, Star, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { SeedSelect } from "@/components/common/SeedSelect";
import { useToast } from "@/components/common/ToastProvider";
import { api } from "@/lib/api";
import type { StyleProfile, StyleProfileInput } from "@/lib/types";
import { isValidHexColor, validateStyleForm } from "@/lib/validation";

interface Props {
  styles: StyleProfile[];
  onRefresh: () => Promise<void>;
}

const EMPTY_STYLE: StyleProfileInput = {
  name: "",
  description: "",
  visual_prompt: "",
  negative_prompt: "watermark, blurry text",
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
    camera_motion: 0.65,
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

export const StyleLab: React.FC<Props> = ({ styles, onRefresh }) => {
  const { notify } = useToast();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<StyleProfileInput>(EMPTY_STYLE);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return styles;
    return styles.filter(
      (s) => s.name.toLowerCase().includes(q) || s.visual_prompt.toLowerCase().includes(q),
    );
  }, [styles, query]);

  const startNew = () => {
    setEditingId(null);
    setForm(EMPTY_STYLE);
    setFieldErrors({});
  };

  const selectForEdit = (s: StyleProfile) => {
    setEditingId(s.id);
    setForm({
      name: s.name,
      description: s.description,
      visual_prompt: s.visual_prompt,
      negative_prompt: s.negative_prompt,
      render_mode: s.render_mode,
      aspect_ratio: s.aspect_ratio,
      fps: s.fps,
      palette: { ...s.palette },
      typography: { ...s.typography },
      motion_config: { ...s.motion_config },
      code_directives: s.code_directives,
      reference_image_ids: [...s.reference_image_ids],
      is_favorite: s.is_favorite,
    });
    setFieldErrors({});
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors = validateStyleForm(form);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      notify(Object.values(errors)[0], "error");
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await api.updateStyle(editingId, form);
        notify(`已更新风格《${form.name}》`, "success");
      } else {
        const created = await api.createStyle(form);
        setEditingId(created.id);
        notify(`已创建风格《${created.name}》`, "success");
      }
      await onRefresh();
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 1600);
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDeleteId) return;
    const id = pendingDeleteId;
    setPendingDeleteId(null);
    await api.deleteStyle(id);
    if (editingId === id) startNew();
    await onRefresh();
    notify("风格已删除", "info");
  };

  return (
    <div className="space-y-4 seed-step-in">
      <ConfirmDialog
        open={Boolean(pendingDeleteId)}
        title="删除此自定义风格？"
        description="历史已生成的 MV 会保留风格快照，新任务将无法再选择此风格。"
        confirmLabel="删除"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPendingDeleteId(null)}
      />

      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-seed-blue">
            <Palette className="w-3.5 h-3.5" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-slate-900 leading-tight">自定义风格库</h1>
            <p className="text-[11px] text-slate-500">自由定义色板、排版、节拍响应与导演指令，随时在视频创作中调用</p>
          </div>
        </div>
        <button onClick={startNew} className="seed-btn px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 shrink-0">
          <Plus className="w-3.5 h-3.5" />
          新建风格
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
        {/* Compact Style List */}
        <div className="md:col-span-4 seed-panel rounded-2xl p-3 space-y-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索自定义风格..."
              className="seed-input w-full rounded-xl pl-8 pr-3 py-1.5 text-xs"
            />
          </div>
          <div className="space-y-1.5 max-h-[560px] overflow-y-auto pr-0.5">
            {filtered.length === 0 ? (
              <div className="text-center py-8 text-xs text-slate-400">暂无风格，可在右侧自由创建</div>
            ) : (
              filtered.map((s) => (
                <div
                  key={s.id}
                  onClick={() => selectForEdit(s)}
                  className={`group seed-card rounded-xl p-2.5 cursor-pointer ${
                    editingId === s.id ? "border-seed-blue bg-blue-50/45" : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      {s.is_favorite ? <Star className="w-3 h-3 text-amber-400 fill-amber-400 shrink-0" /> : null}
                      <span title={s.name} className="text-xs font-semibold text-slate-800 truncate">{s.name}</span>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setPendingDeleteId(s.id);
                      }}
                      className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-rose-500 transition shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                  <p title={s.visual_prompt} className="text-[11px] text-slate-500 truncate mt-0.5">{s.visual_prompt}</p>
                  <div className="flex items-center justify-between mt-2">
                    <div className="flex gap-1">
                      {Object.values(s.palette).map((hex, i) => (
                        <span key={i} className="w-3.5 h-3.5 rounded-full border border-white shadow-sm ring-1 ring-slate-200" style={{ backgroundColor: hex }} />
                      ))}
                    </div>
                    <span className="text-[10px] font-medium text-slate-500">
                      {s.render_mode === "hybrid_image" ? "混合渲染" : "纯代码"} · {s.aspect_ratio}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Compact Editor + Live Miniature Preview */}
        <form onSubmit={handleSave} noValidate className="md:col-span-8 seed-panel rounded-2xl p-4 space-y-4">
          <div
            className="rounded-xl p-4 min-h-[140px] flex flex-col justify-between border border-blue-100 shadow-inner transition-all"
            style={{
              backgroundColor: isValidHexColor(form.palette.background) ? form.palette.background : "#0A1026",
              backgroundImage: `radial-gradient(circle at 20% 25%, ${isValidHexColor(form.palette.primary) ? form.palette.primary : "#2563EB"}66 0%, transparent 55%), radial-gradient(circle at 80% 75%, ${isValidHexColor(form.palette.secondary) ? form.palette.secondary : "#38BDF8"}55 0%, transparent 55%)`,
            }}
          >
            <div className="flex justify-between text-[10px] font-mono text-white/75">
              <span>LIVE PREVIEW · {form.aspect_ratio} · {form.fps}FPS</span>
              <span>{form.render_mode === "hybrid_image" ? "CODE + AI IMAGE" : "PURE CODE"}</span>
            </div>
            <div className="text-center py-2">
              <div className="text-lg font-bold tracking-tight" style={{ color: form.palette.text }}>
                {form.name || "Custom Visual Style"}
              </div>
              <div className="text-[11px] text-white/70 truncate max-w-md mx-auto">
                {form.visual_prompt || "输入视觉描述以实时预览"}
              </div>
            </div>
            <div className="flex items-end justify-center gap-1 h-4">
              {Array.from({ length: 22 }).map((_, i) => (
                <span
                  key={i}
                  className="w-1 h-full rounded-full seed-eq-bar"
                  style={{
                    background: `linear-gradient(180deg, ${form.palette.accent}, ${form.palette.secondary})`,
                    animationDelay: `${(i % 6) * 110}ms`,
                  }}
                />
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-medium text-slate-600 mb-1 block">风格名称 *</label>
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="例如：晴空琉璃 / 液态银白"
                className={`seed-input w-full rounded-xl px-3 py-1.5 text-xs ${fieldErrors.name ? "border-rose-400" : ""}`}
              />
              {fieldErrors.name ? <p className="text-[10px] text-rose-500 mt-0.5">{fieldErrors.name}</p> : null}
            </div>
            <div>
              <label className="text-[11px] font-medium text-slate-600 mb-1 block">简短说明</label>
              <input
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="适用曲风或情绪..."
                className="seed-input w-full rounded-xl px-3 py-1.5 text-xs"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] font-medium text-slate-600 mb-1 block">视觉风格描述 Prompt *</label>
            <textarea
              rows={2}
              value={form.visual_prompt}
              onChange={(e) => setForm({ ...form, visual_prompt: e.target.value })}
              className={`seed-input w-full rounded-xl px-3 py-2 text-xs ${fieldErrors.visual_prompt ? "border-rose-400" : ""}`}
            />
            {fieldErrors.visual_prompt ? <p className="text-[10px] text-rose-500 mt-0.5">{fieldErrors.visual_prompt}</p> : null}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-medium text-slate-600 mb-1.5 block">五色自定义调色板</label>
              <div className="grid grid-cols-5 gap-1.5">
                {(["background", "primary", "secondary", "accent", "text"] as const).map((k) => (
                  <div key={k} className="rounded-lg bg-blue-50/50 border border-blue-100 p-1.5 flex flex-col items-center gap-1">
                    <input
                      type="color"
                      value={isValidHexColor(form.palette[k]) ? form.palette[k] : "#0052FF"}
                      onChange={(e) => setForm({ ...form, palette: { ...form.palette, [k]: e.target.value.toUpperCase() } })}
                      className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent"
                    />
                    <input
                      value={form.palette[k]}
                      onChange={(e) => setForm({ ...form, palette: { ...form.palette, [k]: e.target.value.toUpperCase() } })}
                      maxLength={7}
                      className="w-full text-center bg-transparent text-[9px] font-mono text-slate-600 focus:outline-none"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] font-medium text-slate-600 mb-1 block">渲染引擎</label>
                <SeedSelect
                  compact
                  value={form.render_mode}
                  options={[
                    { value: "hybrid_image", label: "混合代码+生图" },
                    { value: "pure_code", label: "纯代码模式" },
                  ]}
                  onChange={(v) => setForm({ ...form, render_mode: v as StyleProfileInput["render_mode"] })}
                />
              </div>
              <div>
                <label className="text-[11px] font-medium text-slate-600 mb-1 block">画幅 / FPS</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <SeedSelect
                    compact
                    value={form.aspect_ratio}
                    options={[
                      { value: "16:9", label: "16:9" },
                      { value: "9:16", label: "9:16" },
                      { value: "1:1", label: "1:1" },
                    ]}
                    onChange={(v) => setForm({ ...form, aspect_ratio: v as StyleProfileInput["aspect_ratio"] })}
                  />
                  <SeedSelect
                    compact
                    value={String(form.fps)}
                    options={[
                      { value: "24", label: "24 fps" },
                      { value: "30", label: "30 fps" },
                      { value: "60", label: "60 fps" },
                    ]}
                    onChange={(v) => setForm({ ...form, fps: Number(v) as 24 | 30 | 60 })}
                  />
                </div>
              </div>
              <div>
                <label className="text-[11px] font-medium text-slate-600 mb-1 block">歌词排版与动效（AI 自主推理 / 自由描述）</label>
                <input
                  value={form.typography.lyric_style}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      typography: { ...form.typography, lyric_style: e.target.value },
                    })
                  }
                  placeholder="留空由 AI 按歌曲故事原创推理，或自由描述..."
                  className="seed-input w-full rounded-xl px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] font-medium text-slate-600 mb-1 block">镜头与转场语言（AI 自主推理 / 自由描述）</label>
                <input
                  value={form.motion_config.transition_style}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      motion_config: {
                        ...form.motion_config,
                        transition_style: e.target.value,
                      },
                    })
                  }
                  placeholder="留空由 AI 按节拍情绪原创推理，或自由描述..."
                  className="seed-input w-full rounded-xl px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-100">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={form.is_favorite}
                onChange={(e) => setForm({ ...form, is_favorite: e.target.checked })}
                className="rounded accent-blue-600"
              />
              置顶常用
            </label>
            <button type="submit" disabled={saving} className="seed-btn px-5 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5">
              {savedToast ? <Check className="w-3.5 h-3.5" /> : saving ? <Sparkles className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              {savedToast ? "已保存" : editingId ? "更新风格" : "保存风格"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
