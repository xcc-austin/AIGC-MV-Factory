import React, { useMemo, useRef, useState } from "react";
import { BookOpen, Sparkles, X } from "lucide-react";
import type { AgentSkill } from "@/lib/types";

interface Props {
  value: string;
  onChange: (next: string) => void;
  skills: AgentSkill[];
  selectedSkills: string[];
  onSelectedSkillsChange: (next: string[]) => void;
  placeholder?: string;
  error?: string;
}

export const SkillSlashInput: React.FC<Props> = ({
  value,
  onChange,
  skills,
  selectedSkills,
  onSelectedSkillsChange,
  placeholder = "描述画面风格、光影与镜头语言... 输入 / 随时调用 Agent Skill",
  error,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashQuery, setSlashQuery] = useState("");
  const [highlightIdx, setHighlightIdx] = useState(0);

  const enabledSkills = useMemo(() => skills.filter((s) => s.enabled), [skills]);

  const filteredSkills = useMemo(() => {
    const q = slashQuery.trim().toLowerCase();
    if (!q) return enabledSkills;
    return enabledSkills.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q),
    );
  }, [enabledSkills, slashQuery]);

  const handleTextChange = (nextVal: string) => {
    onChange(nextVal);
    const cursor = textareaRef.current?.selectionStart ?? nextVal.length;
    const before = nextVal.slice(0, cursor);
    const match = before.match(/(?:^|\s)\/([a-zA-Z0-9_-]*)$/);
    if (match) {
      setSlashOpen(true);
      setSlashQuery(match[1]);
      setHighlightIdx(0);
    } else {
      setSlashOpen(false);
      setSlashQuery("");
    }
  };

  const applySkill = (skill: AgentSkill) => {
    if (!selectedSkills.includes(skill.name)) {
      onSelectedSkillsChange([...selectedSkills, skill.name]);
    }
    // Strip the trailing "/query" token cleanly from text
    const cursor = textareaRef.current?.selectionStart ?? value.length;
    const before = value.slice(0, cursor);
    const after = value.slice(cursor);
    const cleanedBefore = before.replace(/(?:^|\s)\/[a-zA-Z0-9_-]*$/, (m) => (m.startsWith(" ") ? " " : ""));
    onChange((cleanedBefore + after).trimStart());
    setSlashOpen(false);
    setSlashQuery("");
    textareaRef.current?.focus();
  };

  const removeSkill = (name: string) => {
    onSelectedSkillsChange(selectedSkills.filter((item) => item !== name));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!slashOpen || filteredSkills.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIdx((prev) => (prev + 1) % filteredSkills.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIdx((prev) => (prev - 1 + filteredSkills.length) % filteredSkills.length);
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      applySkill(filteredSkills[highlightIdx]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setSlashOpen(false);
    }
  };

  return (
    <div className="relative space-y-1.5">
      {/* Header row with /skill trigger */}
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-slate-600">画面创意与导演指令 *</span>
        <button
          type="button"
          onClick={() => {
            setSlashOpen((prev) => !prev);
            setSlashQuery("");
            setHighlightIdx(0);
          }}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono bg-blue-50 hover:bg-blue-100 text-seed-blue border border-blue-200/80 transition"
        >
          <Sparkles className="w-2.5 h-2.5" />
          /skill 调用
        </button>
      </div>

      {/* Selected /skill Chips */}
      {selectedSkills.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {selectedSkills.map((name) => (
            <span
              key={name}
              className="seed-pop-in inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full text-[10px] font-mono bg-gradient-to-r from-blue-50 to-sky-50 text-seed-blue border border-blue-200"
            >
              <span>/{name}</span>
              <button
                type="button"
                onClick={() => removeSkill(name)}
                className="p-0.5 rounded-full hover:bg-blue-200/60 transition"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </span>
          ))}
        </div>
      ) : null}

      {/* Compact Seedance Prompt Box */}
      <textarea
        ref={textareaRef}
        rows={3}
        value={value}
        onChange={(e) => handleTextChange(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className={`seed-input w-full rounded-xl px-3 py-2 text-xs leading-relaxed resize-none ${
          error ? "border-rose-400" : ""
        }`}
      />

      {error ? <p className="text-[11px] text-rose-500">{error}</p> : null}

      {/* Floating Opaque Frosted White /skill Autocomplete Popover */}
      {slashOpen ? (
        <div className="absolute left-0 right-0 z-50 mt-1 rounded-xl p-1.5 bg-white border border-blue-200 shadow-2xl shadow-blue-900/15 seed-pop-in">
          <div className="flex items-center justify-between px-2 py-1 border-b border-slate-100 text-[10px] font-mono text-slate-400">
            <span className="flex items-center gap-1">
              <BookOpen className="w-3 h-3 text-seed-blue" />
              选择要挂载的 /skill（↑↓ 回车确认）
            </span>
            <button type="button" onClick={() => setSlashOpen(false)} className="hover:text-slate-700">
              ESC
            </button>
          </div>

          <div className="max-h-44 overflow-y-auto py-1 space-y-0.5">
            {filteredSkills.length === 0 ? (
              <div className="px-3 py-2 text-[11px] text-slate-400 text-center">没有匹配的已启用 Skill</div>
            ) : (
              filteredSkills.map((skill, idx) => {
                const active = idx === highlightIdx;
                const alreadyAdded = selectedSkills.includes(skill.name);
                return (
                  <button
                    key={skill.name}
                    type="button"
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => applySkill(skill)}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-start justify-between gap-2 transition ${
                      active ? "bg-blue-50 text-seed-blue" : "hover:bg-slate-50 text-slate-700"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-mono font-semibold truncate">/{skill.name}</span>
                        <span
                          className={`text-[9px] font-mono px-1.5 py-0.2 rounded-full ${
                            skill.source === "custom"
                              ? "bg-sky-100 text-sky-700"
                              : "bg-slate-100 text-slate-500"
                          }`}
                        >
                          {skill.source === "custom" ? "自定义" : skill.category}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-500 truncate mt-0.5">{skill.description}</p>
                    </div>
                    {alreadyAdded ? (
                      <span className="text-[9px] font-mono text-emerald-600 shrink-0 mt-0.5">已挂载</span>
                    ) : null}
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
