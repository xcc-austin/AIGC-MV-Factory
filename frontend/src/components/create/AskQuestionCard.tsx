import React, { useState } from "react";
import { Check, CheckCircle2, ChevronRight, CornerDownLeft, Sparkles } from "lucide-react";
import { ChatMarkdown } from "@/components/common/ChatMarkdown";
import type { AgentQuestion } from "@/lib/types";

interface Props {
  questions: AgentQuestion[];
  disabled?: boolean;
  onSubmit: (formattedReply: string) => void;
}

function splitOptionLabel(raw: string): { title: string; subtitle: string } {
  const cleaned = raw.replace(/^[A-Za-z0-9][.、\s]+/, "").trim();
  const sepMatch = cleaned.split(/[｜|·—–:：]/);
  if (sepMatch.length >= 2) {
    return {
      title: sepMatch[0].trim(),
      subtitle: sepMatch.slice(1).join(" · ").trim(),
    };
  }
  return { title: cleaned || raw, subtitle: "" };
}

export const AskQuestionCard: React.FC<Props> = ({ questions, disabled = false, onSubmit }) => {
  const [activeIdx, setActiveIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [customInputs, setCustomInputs] = useState<Record<string, string>>({});
  const [customMode, setCustomMode] = useState<Record<string, boolean>>({});

  if (!questions.length) return null;

  const current = questions[Math.min(activeIdx, questions.length - 1)];
  const answeredCount = questions.filter((q) => {
    const val = customMode[q.id] ? (customInputs[q.id] || "").trim() : answers[q.id];
    return Boolean(val);
  }).length;

  const pickOption = (q: AgentQuestion, opt: string) => {
    setCustomMode((p) => ({ ...p, [q.id]: false }));
    setAnswers((p) => ({ ...p, [q.id]: opt }));
    // Smoothly auto-advance to next unanswered question (Antigravity / Codex UX!)
    if (questions.length > 1 && activeIdx < questions.length - 1) {
      setTimeout(() => setActiveIdx((idx) => Math.min(questions.length - 1, idx + 1)), 140);
    }
  };

  const handleConfirmAll = () => {
    const lines = questions
      .map((q) => {
        const val = customMode[q.id] ? (customInputs[q.id] || "").trim() : answers[q.id];
        return val ? `${q.question}：${val}` : "";
      })
      .filter(Boolean);
    if (lines.length === 0) return;
    onSubmit(lines.join("\n"));
  };

  return (
    <div className="seed-pop-in rounded-2xl bg-white border border-sky-200/90 shadow-[0_12px_36px_-18px_rgba(2,132,199,0.28)] overflow-hidden">
      {/* Header Stepper Bar (Codex / Antigravity Interactive Prompt Header) */}
      <div className="px-4 py-2.5 bg-gradient-to-r from-sky-50/90 via-blue-50/60 to-white border-b border-sky-100 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded-lg bg-sky-500 text-white flex items-center justify-center">
            <Sparkles className="w-3 h-3" />
          </span>
          <span className="text-xs font-semibold text-slate-800">需要你的确认</span>
          <span className="text-[10.5px] font-mono text-sky-600 bg-white px-2 py-0.5 rounded-full border border-sky-100">
            {answeredCount}/{questions.length} 已选
          </span>
        </div>

        {questions.length > 1 ? (
          <div className="flex items-center gap-1">
            {questions.map((q, idx) => {
              const isDone = Boolean(customMode[q.id] ? (customInputs[q.id] || "").trim() : answers[q.id]);
              const isCurr = idx === activeIdx;
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setActiveIdx(idx)}
                  className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium inline-flex items-center gap-1 transition ${
                    isCurr
                      ? "bg-slate-900 text-white"
                      : isDone
                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                        : "bg-white text-slate-500 border border-slate-200 hover:border-sky-300"
                  }`}
                >
                  {isDone && !isCurr ? <Check className="w-2.5 h-2.5" /> : null}
                  问题 {idx + 1}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Active Question Body */}
      <div className="p-4 space-y-2.5">
        <div className="text-[13px] font-semibold text-slate-900 leading-snug flex items-start gap-1">
          {questions.length > 1 ? <span className="shrink-0">{activeIdx + 1}.</span> : null}
          <ChatMarkdown content={current.question} className="text-[13px] font-semibold text-slate-900 [&>p]:m-0" />
        </div>

        {/* Clean Numbered Radio List (exact Antigravity / Codex clarity!) */}
        <div className="space-y-1.5">
          {current.options.map((opt, idx) => {
            const { title, subtitle } = splitOptionLabel(opt);
            const selected = !customMode[current.id] && answers[current.id] === opt;
            return (
              <button
                key={opt}
                type="button"
                disabled={disabled}
                onClick={() => pickOption(current, opt)}
                className={`w-full text-left px-3 py-2.5 rounded-xl border flex items-center gap-3 transition-all ${
                  selected
                    ? "bg-sky-50/90 border-sky-400 shadow-[0_2px_10px_-4px_rgba(2,132,199,0.28)]"
                    : "bg-slate-50/55 border-slate-200/75 hover:bg-white hover:border-sky-300"
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-md text-[10.5px] font-mono font-semibold flex items-center justify-center shrink-0 transition ${
                    selected
                      ? "bg-sky-500 text-white"
                      : "bg-white text-slate-500 border border-slate-200"
                  }`}
                >
                  {selected ? <Check className="w-3 h-3" /> : idx + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className={`text-xs font-medium leading-snug ${selected ? "text-sky-900" : "text-slate-800"}`}>
                    {title}
                  </div>
                  {subtitle ? (
                    <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">{subtitle}</div>
                  ) : null}
                </div>
                <ChevronRight className={`w-3.5 h-3.5 shrink-0 transition ${selected ? "text-sky-500" : "text-slate-300"}`} />
              </button>
            );
          })}

          {/* Built-in Inline "Other / Custom" Row */}
          {current.allow_custom !== false ? (
            <div
              onClick={() => setCustomMode((p) => ({ ...p, [current.id]: true }))}
              className={`rounded-xl border px-3 py-2 flex items-center gap-3 transition ${
                customMode[current.id]
                  ? "bg-sky-50/70 border-sky-400"
                  : "bg-slate-50/40 border-dashed border-slate-200 hover:border-sky-300 cursor-text"
              }`}
            >
              <span
                className={`w-5 h-5 rounded-md text-[10.5px] font-mono font-semibold flex items-center justify-center shrink-0 ${
                  customMode[current.id] ? "bg-sky-500 text-white" : "bg-white text-slate-400 border border-slate-200"
                }`}
              >
                +
              </span>
              <input
                value={customInputs[current.id] || ""}
                onFocus={() => setCustomMode((p) => ({ ...p, [current.id]: true }))}
                onChange={(e) => {
                  setCustomMode((p) => ({ ...p, [current.id]: true }));
                  setCustomInputs((p) => ({ ...p, [current.id]: e.target.value }));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    if (activeIdx < questions.length - 1) {
                      setActiveIdx((idx) => idx + 1);
                    } else {
                      handleConfirmAll();
                    }
                  }
                }}
                placeholder="其他想法：直接输入你的自定义要求..."
                className="flex-1 bg-transparent text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none"
              />
            </div>
          ) : null}
        </div>
      </div>

      {/* Crisp Footer Bar */}
      <div className="px-4 py-2.5 bg-slate-50/70 border-t border-slate-100 flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => onSubmit("按你作为导演最推荐的方案来安排即可，直接输出确认方案")}
          className="text-[11px] text-slate-500 hover:text-sky-600 transition"
        >
          全权交给导演推荐
        </button>

        <div className="flex items-center gap-2">
          {questions.length > 1 && activeIdx < questions.length - 1 ? (
            <button
              type="button"
              onClick={() => setActiveIdx((idx) => idx + 1)}
              className="seed-btn-ghost px-3 py-1.5 rounded-full text-xs font-medium"
            >
              下一题 →
            </button>
          ) : null}
          <button
            type="button"
            disabled={disabled || answeredCount === 0}
            onClick={handleConfirmAll}
            className="seed-btn px-4 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>提交确认 ({answeredCount}/{questions.length})</span>
            <CornerDownLeft className="w-3 h-3 opacity-80" />
          </button>
        </div>
      </div>
    </div>
  );
};
