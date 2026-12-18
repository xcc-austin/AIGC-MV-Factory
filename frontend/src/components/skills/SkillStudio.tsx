import React, { useMemo, useState } from "react";
import { BookOpen, Check, FileUp, Plus, Power, Save, Search, Sparkles, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { SeedSelect } from "@/components/common/SeedSelect";
import { useToast } from "@/components/common/ToastProvider";
import { api } from "@/lib/api";
import type { AgentSkill } from "@/lib/types";
import { validateSkillFile, validateSkillForm } from "@/lib/validation";
import { MarkdownRichEditor } from "./MarkdownRichEditor";

interface Props {
  skills: AgentSkill[];
  onRefreshSkills: () => Promise<void>;
}

const CATEGORY_OPTIONS = [
  { value: "direction", label: "镜头与视觉分镜", sublabel: "运镜轨迹、景深与分幕设计" },
  { value: "coding", label: "音画律动与特效", sublabel: "三频音频驱动与 Remotion 动画" },
  { value: "qa", label: "画质与排版审片", sublabel: "字幕对比度、构图与安全边距" },
  { value: "custom", label: "通用创作技能", sublabel: "自定义美学与导演偏好" },
];

const EMPTY_SKILL = {
  name: "",
  version: "1.0.0",
  category: "direction",
  description: "",
  body: "# 自定义创作技能\n\n> 描述你希望导演与渲染引擎严格遵守的视觉美学与节奏规则。\n\n## 核心规范\n\n1. **镜头语言**：优先使用 `slow_pan` 与柔和景深过渡。\n2. **节奏响应**：副歌重拍触发光晕脉冲与字幕弹跳。\n",
  enabled: true,
};

export const SkillStudio: React.FC<Props> = ({ skills, onRefreshSkills }) => {
  const { notify } = useToast();
  const [selectedName, setSelectedName] = useState<string | null>(skills[0]?.name ?? null);
  const [form, setForm] = useState(
    skills[0]
      ? {
          name: skills[0].name,
          version: skills[0].version,
          category: skills[0].category,
          description: skills[0].description,
          body: skills[0].body || "",
          enabled: skills[0].enabled,
        }
      : EMPTY_SKILL,
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [pendingDeleteName, setPendingDeleteName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [savedToast, setSavedToast] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q));
  }, [skills, query]);

  const pickSkill = (s: AgentSkill) => {
    setSelectedName(s.name);
    setForm({
      name: s.name,
      version: s.version,
      category: s.category,
      description: s.description,
      body: s.body || "",
      enabled: s.enabled,
    });
    setFieldErrors({});
  };

  const startNew = () => {
    setSelectedName(null);
    setForm(EMPTY_SKILL);
    setFieldErrors({});
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors = validateSkillForm(form);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      notify(Object.values(errors)[0], "error");
      return;
    }
    setSaving(true);
    try {
      const saved = await api.createSkill(form);
      await onRefreshSkills();
      pickSkill(saved);
      setSavedToast(true);
      notify(`已保存技能 /${saved.name}`, "success");
      setTimeout(() => setSavedToast(false), 1600);
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setSaving(false);
    }
  };

  const handleImportFile = async (file: File) => {
    const err = validateSkillFile(file);
    if (err) {
      notify(err, "error");
      return;
    }
    setImporting(true);
    try {
      const imported = await api.importSkill(file);
      await onRefreshSkills();
      pickSkill(imported);
      notify(`已导入技能 /${imported.name}`, "success");
    } catch (e) {
      notify((e as Error).message, "error");
    } finally {
      setImporting(false);
    }
  };

  const handleToggle = async (s: AgentSkill) => {
    const updated = await api.updateSkill(s.name, { enabled: !s.enabled });
    await onRefreshSkills();
    if (selectedName === s.name) pickSkill(updated);
    notify(`/${s.name} 已${updated.enabled ? "启用" : "停用"}`, "info");
  };

  const confirmDelete = async () => {
    if (!pendingDeleteName) return;
    const name = pendingDeleteName;
    setPendingDeleteName(null);
    await api.deleteSkill(name);
    await onRefreshSkills();
    if (selectedName === name) startNew();
    notify(`已删除技能 /${name}`, "info");
  };

  return (
    <div className="space-y-4 seed-step-in">
      <ConfirmDialog
        open={Boolean(pendingDeleteName)}
        title={`删除自定义技能 /${pendingDeleteName}？`}
        description="删除后该技能将从列表中移除，无法再通过 / 调用。"
        confirmLabel="确认删除"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPendingDeleteName(null)}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-2xl bg-sky-50 border border-sky-100 flex items-center justify-center text-sky-600 shrink-0 shadow-xs">
            <BookOpen className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-slate-900 leading-tight">Agent 技能库（Markdown .md）</h1>
            <p className="text-[11.5px] text-slate-500 truncate">所有 Agent Skill 均以标准 .md 文档维护，支持可视化编辑与导入，创作时输入 / 即可调用</p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <label className="seed-btn-ghost px-3.5 py-2 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer">
            <FileUp className="w-3.5 h-3.5 text-sky-600" />
            {importing ? "导入中..." : "导入 .md 技能"}
            <input
              type="file"
              accept=".md,.markdown,.skill,.txt"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportFile(f);
                e.currentTarget.value = "";
              }}
            />
          </label>
          <button onClick={startNew} className="seed-btn px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5" />
            新建技能
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-4 xl:col-span-3 seed-panel rounded-2xl p-3 space-y-2.5 bg-white">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索创作技能..."
              className="seed-input w-full rounded-xl pl-8 pr-3 py-1.5 text-xs"
            />
          </div>

          <div className="space-y-1.5 max-h-[560px] overflow-y-auto pr-0.5">
            {filtered.map((s) => (
              <div
                key={s.name}
                onClick={() => pickSkill(s)}
                className={`seed-card rounded-xl p-2.5 cursor-pointer ${
                  selectedName === s.name ? "border-sky-400 bg-sky-50/55 ring-1 ring-sky-200/70" : ""
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-mono font-semibold text-sky-700 truncate">/{s.name}</span>
                      <span
                        className={`text-[9px] px-1.5 py-0.2 rounded-full font-medium shrink-0 ${
                          s.source === "agent_skill" ? "bg-sky-100 text-sky-700" : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {s.source === "agent_skill" ? "自定义" : "自带"}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">{s.description}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleToggle(s);
                      }}
                      title={s.enabled ? "点击停用" : "点击启用"}
                      className={`p-1 rounded-lg transition ${
                        s.enabled ? "text-emerald-600 bg-emerald-50" : "text-slate-400 bg-slate-100"
                      }`}
                    >
                      <Power className="w-3 h-3" />
                    </button>
                    {s.source === "agent_skill" ? (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setPendingDeleteName(s.name);
                        }}
                        title="删除技能"
                        className="p-1 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 transition"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <form onSubmit={handleSave} noValidate className="lg:col-span-8 xl:col-span-9 seed-panel rounded-2xl p-4 sm:p-5 space-y-3.5 bg-white">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-medium text-slate-600 mb-1 block">技能标识名 *</label>
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="例如：neon-film-style"
                className={`seed-input w-full rounded-xl px-3 py-2 text-xs font-mono ${fieldErrors.name ? "border-rose-400" : ""}`}
              />
              {fieldErrors.name ? <p className="text-[10px] text-rose-500 mt-0.5">{fieldErrors.name}</p> : null}
            </div>
            <div>
              <label className="text-[11px] font-medium text-slate-600 mb-1 block">技能类别</label>
              <SeedSelect
                value={form.category}
                options={CATEGORY_OPTIONS}
                onChange={(val) => setForm({ ...form, category: val })}
                header="选择技能类别"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] font-medium text-slate-600 mb-1 block">技能简介 *</label>
            <input
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="一句话说明这个创作技能的画面效果..."
              className={`seed-input w-full rounded-xl px-3 py-2 text-xs ${fieldErrors.description ? "border-rose-400" : ""}`}
            />
          </div>

          <div>
            <label className="text-[11px] font-medium text-slate-600 mb-1.5 block">技能规则内容（Markdown 富文本编辑与实时预览）*</label>
            <MarkdownRichEditor
              value={form.body}
              onChange={(next) => setForm({ ...form, body: next })}
              minHeight={320}
            />
            {fieldErrors.body ? <p className="text-[10px] text-rose-500 mt-1">{fieldErrors.body}</p> : null}
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-100">
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                className="rounded accent-blue-600"
              />
              立即启用该创作技能
            </label>
            <button type="submit" disabled={saving} className="seed-btn px-5 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5">
              {savedToast ? <Check className="w-3.5 h-3.5" /> : saving ? <Sparkles className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              {savedToast ? "已保存" : "保存技能"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
