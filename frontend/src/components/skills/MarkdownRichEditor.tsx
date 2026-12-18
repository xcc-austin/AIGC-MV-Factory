import React, { useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Bold,
  Code,
  Columns2,
  Eye,
  FileCode2,
  Heading1,
  Heading2,
  Italic,
  List,
  ListOrdered,
  Minus,
  PenLine,
  Quote,
  Table2,
} from "lucide-react";

interface Props {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  minHeight?: number;
}

type ViewMode = "write" | "split" | "preview";

export const MarkdownRichEditor: React.FC<Props> = ({
  value,
  onChange,
  placeholder = "在此编写 Markdown 创作规范...",
  minHeight = 320,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [mode, setMode] = useState<ViewMode>("split");

  const applyWrap = (prefix: string, suffix = "", defaultText = "内容") => {
    const el = textareaRef.current;
    if (!el) {
      onChange(`${value}${prefix}${defaultText}${suffix}`);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = value.slice(start, end) || defaultText;
    const next = `${value.slice(0, start)}${prefix}${selected}${suffix}${value.slice(end)}`;
    onChange(next);
    window.requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
    });
  };

  const applyLinePrefix = (prefix: string, sample: string) => {
    const el = textareaRef.current;
    if (!el) {
      onChange(`${value}\n${prefix}${sample}`);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = value.slice(start, end);
    const needsLeadNewline = start > 0 && value[start - 1] !== "\n" ? "\n" : "";
    const insertion = selected
      ? selected
          .split("\n")
          .map((line) => `${prefix}${line}`)
          .join("\n")
      : `${prefix}${sample}`;
    const next = `${value.slice(0, start)}${needsLeadNewline}${insertion}${value.slice(end)}`;
    onChange(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = start + needsLeadNewline.length + insertion.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const tools = [
    { icon: Heading1, title: "一级标题", action: () => applyLinePrefix("# ", "章节标题") },
    { icon: Heading2, title: "二级标题", action: () => applyLinePrefix("## ", "子标题") },
    { icon: Bold, title: "粗体", action: () => applyWrap("**", "**", "强调要点") },
    { icon: Italic, title: "斜体", action: () => applyWrap("*", "*", "细节说明") },
    { icon: Code, title: "行内代码", action: () => applyWrap("`", "`", "slow_pan") },
    {
      icon: FileCode2,
      title: "代码块",
      action: () => applyWrap("\n```tsx\n", "\n```\n", "// 运镜参数示例"),
    },
    { icon: List, title: "无序列表", action: () => applyLinePrefix("- ", "镜头规则") },
    { icon: ListOrdered, title: "有序列表", action: () => applyLinePrefix("1. ", "执行步骤") },
    { icon: Quote, title: "引用块", action: () => applyLinePrefix("> ", "导演美学提示") },
    {
      icon: Table2,
      title: "插入表格",
      action: () =>
        applyWrap(
          "\n| 段落 | 运镜 | 节奏 |\n| --- | --- | --- |\n| 副歌 | 推进 | 强重拍 |\n",
          "",
          "",
        ),
    },
    { icon: Minus, title: "分割线", action: () => applyWrap("\n---\n", "", "") },
  ];

  return (
    <div className="rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-[0_2px_10px_-6px_rgba(15,23,42,0.08)]">
      {/* Rich Markdown Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50/90 border-b border-slate-200/80">
        <div className="flex flex-wrap items-center gap-0.5">
          {tools.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.title}
                type="button"
                title={t.title}
                onClick={() => {
                  if (mode === "preview") setMode("split");
                  t.action();
                }}
                className="p-1.5 rounded-lg text-slate-600 hover:text-sky-700 hover:bg-white hover:shadow-xs transition"
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            );
          })}
        </div>

        {/* Mode Switcher */}
        <div className="seed-segmented text-[11px]">
          {(
            [
              ["write", "编辑", PenLine],
              ["split", "分屏实时预览", Columns2],
              ["preview", "富文本预览", Eye],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMode(id)}
              className={`px-2.5 py-1 rounded-full inline-flex items-center gap-1 transition font-medium ${
                mode === id
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <Icon className="w-3 h-3" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Editor & Live Rich Preview Surface */}
      <div
        className={`grid ${mode === "split" ? "grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80" : "grid-cols-1"}`}
        style={{ minHeight }}
      >
        {mode !== "preview" ? (
          <div className="flex flex-col bg-[#fbfdff]">
            <textarea
              ref={textareaRef}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              placeholder={placeholder}
              style={{ minHeight }}
              className="w-full flex-1 bg-transparent p-4 text-[12.5px] font-mono text-slate-800 leading-relaxed focus:outline-none resize-y"
            />
          </div>
        ) : null}

        {mode !== "write" ? (
          <div
            className="p-4 bg-white overflow-y-auto"
            style={{ minHeight, maxHeight: 480 }}
          >
            {value.trim() ? (
              <div className="sonara-md">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{value}</ReactMarkdown>
              </div>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">
                在左侧输入 Markdown，此处实时渲染富文本效果
              </div>
            )}
          </div>
        ) : null}
      </div>

      {/* Subtle Word/Line Status Bar */}
      <div className="px-3.5 py-1.5 bg-slate-50/70 border-t border-slate-100 flex items-center justify-between text-[10.5px] text-slate-400">
        <span>支持 Markdown 标题 · 粗斜体 · 代码块 · 列表 · 引用 · 表格</span>
        <span className="font-mono">
          {value.split("\n").length} 行 · {value.length} 字符
        </span>
      </div>
    </div>
  );
};
