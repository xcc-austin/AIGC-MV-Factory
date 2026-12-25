import React, { useEffect, useState } from "react";
import {
  Activity,
  BookOpen,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Compass,
  Globe,
  Loader2,
  Search,
  Sparkles,
  Wrench,
} from "lucide-react";
import { ChatMarkdown } from "@/components/common/ChatMarkdown";
import type { AgentToolTrace, RequirementCheckItem } from "@/lib/types";

interface ChainProps {
  reasoning?: string;
  toolTraces?: AgentToolTrace[];
  thinkingSteps?: string[];
  durationSec?: number;
  skillsLoaded?: Array<{ agent?: string; skill: string; version: string; reason: string }>;
  defaultOpen?: boolean;
}

export function renderToolIcon(toolName: string) {
  if (toolName === "web_search") return <Globe className="w-3 h-3 text-blue-600 shrink-0" />;
  if (toolName === "lookup_song_info") return <Search className="w-3 h-3 text-sky-600 shrink-0" />;
  if (toolName === "inspect_uploaded_audio_timeline") return <Activity className="w-3 h-3 text-cyan-600 shrink-0" />;
  if (toolName === "update_creative_blueprint") return <Compass className="w-3 h-3 text-indigo-600 shrink-0" />;
  if (toolName === "read_agent_skill") return <BookOpen className="w-3 h-3 text-emerald-600 shrink-0" />;
  if (toolName === "save_creator_memory" || toolName === "recall_creator_memory") {
    return <Brain className="w-3 h-3 text-violet-600 shrink-0" />;
  }
  return <Wrench className="w-3 h-3 text-slate-500 shrink-0" />;
}

/**
 * Antigravity / Codex style collapsible Real Reasoning & LangGraph Tool Execution Trace.
 */
export const AgentThinkingChain: React.FC<ChainProps> = ({
  reasoning = "",
  toolTraces = [],
  thinkingSteps = [],
  durationSec,
  skillsLoaded = [],
  defaultOpen = false,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  const cleanReasoning = (reasoning || "").trim();
  const hasContent =
    Boolean(cleanReasoning) || toolTraces.length > 0 || thinkingSteps.length > 0 || skillsLoaded.length > 0;
  if (!hasContent) return null;

  const toolCount = toolTraces.length;
  const label = durationSec
    ? `已思考 ${durationSec.toFixed(1)}s`
    : toolCount > 0
      ? `执行了 ${toolCount} 次工具调用`
      : `推理过程`;

  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className="group inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100/85 hover:bg-sky-50 border border-slate-200/70 hover:border-sky-200 text-[11px] font-medium text-slate-600 hover:text-sky-700 transition"
      >
        <Brain className="w-3 h-3 text-sky-500" />
        <span>{label}</span>
        {toolCount > 0 ? (
          <span className="text-[10px] text-sky-600 bg-sky-50/90 px-1.5 py-0.2 rounded-full">
            {toolCount} 项工具
          </span>
        ) : null}
        {open ? <ChevronDown className="w-3 h-3 text-slate-400" /> : <ChevronRight className="w-3 h-3 text-slate-400" />}
      </button>

      {open ? (
        <div className="seed-pop-in ml-1 pl-3.5 border-l-2 border-sky-200/90 space-y-2.5 py-1">
          {toolTraces.length > 0 ? (
            <div className="space-y-1.5">
              {toolTraces.map((trace, idx) => (
                <div
                  key={`${trace.tool}-${idx}`}
                  className="flex items-start gap-2 rounded-xl bg-slate-50/90 border border-slate-200/70 px-2.5 py-1.5 text-[11.5px]"
                >
                  <span className="mt-0.5">{renderToolIcon(trace.tool)}</span>
                  <div className="min-w-0 flex-1 leading-snug">
                    <span className="font-medium text-slate-800">{trace.label}</span>
                    {trace.result ? <span className="text-slate-500"> · {trace.result}</span> : null}
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {cleanReasoning ? (
            <div className="text-[11.5px] text-slate-500 leading-relaxed whitespace-pre-wrap break-words bg-white/70 rounded-xl border border-slate-100 px-3 py-2 max-h-72 overflow-y-auto">
              {cleanReasoning}
            </div>
          ) : thinkingSteps.length > 0 ? (
            <ol className="space-y-1.5">
              {thinkingSteps.map((step, idx) => (
                <li key={idx} className="flex items-start gap-2 text-[11.5px] text-slate-600 leading-relaxed">
                  <span className="mt-0.5 w-4 h-4 rounded-full bg-sky-50 border border-sky-200/80 text-sky-700 font-mono text-[9.5px] font-semibold flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <span className="break-words">{step}</span>
                </li>
              ))}
            </ol>
          ) : null}

          {skillsLoaded.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <span className="text-[10px] text-slate-400">已查阅技能：</span>
              {skillsLoaded.map((sk, idx) => (
                <span
                  key={`${sk.skill}-${idx}`}
                  className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-sky-50 text-sky-700 border border-sky-100"
                >
                  /{sk.skill}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

interface ChecklistProps {
  items: RequirementCheckItem[];
}

export const AgentRequirementsStrip: React.FC<ChecklistProps> = ({ items }) => {
  if (!items || items.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
      {items.map((item) => {
        const done = item.status === "done";
        const active = item.status === "in_progress";
        return (
          <span
            key={item.id}
            title={item.detail || item.label}
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] border transition ${
              done
                ? "bg-emerald-50/90 text-emerald-700 border-emerald-200/90 font-medium"
                : active
                  ? "bg-sky-50 text-sky-700 border-sky-300 font-medium"
                  : "bg-slate-50 text-slate-400 border-slate-200/75"
            }`}
          >
            {done ? (
              <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
            ) : active ? (
              <span className="w-2 h-2 rounded-full bg-sky-500 animate-pulse shrink-0" />
            ) : (
              <Circle className="w-2.5 h-2.5 text-slate-300 shrink-0" />
            )}
            <span>{item.label}</span>
          </span>
        );
      })}
    </div>
  );
};

interface LiveStreamProps {
  skills: string[];
  modelName: string;
  liveReasoning: string;
  liveText: string;
  activeTool: { tool: string; label: string } | null;
  liveToolTraces: AgentToolTrace[];
  startedAtIso?: string | null;
}

/**
 * Real-Time SSE Streaming Assistant Turn:
 * Streams live DeepSeek/OpenAI native reasoning, live LangGraph tool calls (web_search / lookup_song_info),
 * and live Markdown answer tokens character-by-character!
 * Survives page refreshes & session switching seamlessly by syncing elapsed time to backend `started_at`.
 */
export const AgentThinkingTimeline: React.FC<LiveStreamProps> = ({
  skills,
  modelName,
  liveReasoning,
  liveText,
  activeTool,
  liveToolTraces,
  startedAtIso,
}) => {
  const computeElapsed = () => {
    const parsed = startedAtIso ? Date.parse(startedAtIso) : NaN;
    const startMs = Number.isFinite(parsed) ? parsed : Date.now();
    return Number((Math.max(0, Date.now() - startMs) / 1000).toFixed(1));
  };

  const [elapsed, setElapsed] = useState<number>(() => computeElapsed());
  const [reasoningExpanded, setReasoningExpanded] = useState(true);

  useEffect(() => {
    const parsed = startedAtIso ? Date.parse(startedAtIso) : NaN;
    const startMs = Number.isFinite(parsed) ? parsed : Date.now();
    setElapsed(Number((Math.max(0, Date.now() - startMs) / 1000).toFixed(1)));
    const timer = window.setInterval(() => {
      setElapsed(Number((Math.max(0, Date.now() - startMs) / 1000).toFixed(1)));
    }, 100);
    return () => window.clearInterval(timer);
  }, [startedAtIso]);

  // Auto-collapse live reasoning slightly once main Markdown answer has flowed nicely, user can reopen anytime
  useEffect(() => {
    if (liveText.length > 60) {
      setReasoningExpanded(false);
    }
  }, [liveText.length > 60]);

  const statusText = activeTool
    ? `${activeTool.label} · ${elapsed.toFixed(1)}s`
    : liveText
      ? `实时输出中 · ${elapsed.toFixed(1)}s`
      : liveReasoning
        ? `深度思考中 · ${elapsed.toFixed(1)}s`
        : `后台思考中 · ${elapsed.toFixed(1)}s`;

  return (
    <div className="flex items-start gap-3 seed-step-in py-1">
      <div className="w-7 h-7 rounded-xl bg-gradient-to-br from-[#0052FF] to-sky-400 text-white flex items-center justify-center shrink-0 shadow-seed-sm mt-0.5">
        <Sparkles className="w-3.5 h-3.5 animate-pulse" />
      </div>
      <div className="flex-1 min-w-0 space-y-2.5 pt-0.5">
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-800">
          <span>Sonara 主控 Agent</span>
          <span className="text-[10.5px] font-mono text-slate-400 font-normal">{modelName || "Auto"}</span>
          <span className="text-[10.5px] font-mono font-normal text-sky-600 bg-sky-50 border border-sky-100 px-2 py-0.5 rounded-full inline-flex items-center gap-1">
            <Loader2 className="w-3 h-3 animate-spin" />
            {statusText}
          </span>
          <span className="text-[10px] font-normal text-slate-400 bg-slate-50 border border-slate-200/70 px-2 py-0.5 rounded-full">
            后台持续运行 · 刷新或切走不中断
          </span>
        </div>

        {/* Live Tool Execution Cards (completed + currently running) */}
        {(skills.length > 0 || liveToolTraces.length > 0 || activeTool) ? (
          <div className="pl-3.5 border-l-2 border-sky-200 space-y-1.5 text-[11.5px]">
            {skills.length > 0 ? (
              <div className="flex items-center gap-2 text-slate-500">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>
                  已挂载技能：
                  {skills.map((s) => (
                    <code key={s} className="mx-1 px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 font-mono text-[10.5px]">
                      /{s}
                    </code>
                  ))}
                </span>
              </div>
            ) : null}

            {liveToolTraces.map((trace, idx) => (
              <div
                key={`${trace.tool}-${idx}`}
                className="flex items-start gap-2 rounded-xl bg-slate-50/95 border border-slate-200/75 px-2.5 py-1.5"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1 leading-snug">
                  <span className="font-medium text-slate-800 inline-flex items-center gap-1">
                    {renderToolIcon(trace.tool)}
                    {trace.label}
                  </span>
                  {trace.result ? <span className="text-slate-500"> · {trace.result}</span> : null}
                </div>
              </div>
            ))}

            {activeTool ? (
              <div className="flex items-center gap-2 rounded-xl bg-sky-50/80 border border-sky-200/80 px-2.5 py-1.5 text-sky-700 font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-sky-600" />
                {renderToolIcon(activeTool.tool)}
                <span>{activeTool.label}</span>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Live Streaming Native Reasoning */}
        {liveReasoning ? (
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setReasoningExpanded((p) => !p)}
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-100/90 hover:bg-sky-50 border border-slate-200/70 text-[11px] font-medium text-slate-600 transition"
            >
              <Brain className="w-3 h-3 text-sky-500" />
              <span>实时思考链</span>
              {reasoningExpanded ? (
                <ChevronDown className="w-3 h-3 text-slate-400" />
              ) : (
                <ChevronRight className="w-3 h-3 text-slate-400" />
              )}
            </button>
            {reasoningExpanded ? (
              <div className="ml-1 pl-3 border-l-2 border-sky-200/80 text-[11.5px] text-slate-500 leading-relaxed whitespace-pre-wrap break-words max-h-52 overflow-y-auto">
                {liveReasoning}
                {!liveText ? <span className="inline-block w-1.5 h-3.5 ml-0.5 bg-sky-400 animate-pulse align-middle" /> : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Live Token-by-Token Streaming Markdown Answer */}
        {liveText ? (
          <div className="relative">
            <ChatMarkdown content={liveText} />
            <span className="inline-block w-2 h-4 ml-1 bg-sky-500 rounded-xs animate-pulse align-middle" />
          </div>
        ) : null}
      </div>
    </div>
  );
};
