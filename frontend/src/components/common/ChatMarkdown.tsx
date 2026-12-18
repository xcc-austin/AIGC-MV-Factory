import React, { useMemo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

interface Props {
  content: string;
  className?: string;
}

/**
 * Normalizes minor LLM Markdown quirks (especially common with CJK punctuation & quotes):
 * 1. Removes stray unclosed trailing `**` at end of lines (e.g. `定完我就给你完整分镜。**`).
 * 2. Pads `**...**` with real ASCII spaces outside the delimiters (preserving fenced & inline code)
 *    because CommonMark §6.2 disqualifies flanking delimiters touching Unicode punctuation like
 *    `《`, `）`, `”`, `：` unless separated by true ASCII whitespace (zero-width spaces do NOT count).
 */
export function normalizeChatMarkdown(raw: string): string {
  if (!raw) return "";
  // Preserve fenced code blocks untouched
  const fenceSegments = raw.split(/(```[\s\S]*?```)/g);
  return fenceSegments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      return seg
        .split("\n")
        .map((line) => {
          // Preserve inline `code` spans untouched while normalizing prose segments
          const inlineParts = line.split(/(`[^`\n]+`)/g);
          let cleaned = inlineParts
            .map((part, pIdx) => {
              if (pIdx % 2 === 1) return part;
              let prose = part;
              // Fix CommonMark CJK punctuation flanking bug using real ASCII spaces around bold spans
              prose = prose.replace(/\*\*([^\n*]+?)\*\*/g, (m, inner: string) => {
                const trimmed = inner.trim();
                return trimmed ? ` **${trimmed}** ` : m;
              });
              return prose;
            })
            .join("");

          // If a line still has an odd number of `**` tokens and ends with a stray `**`, drop it
          const starMatches = cleaned.match(/\*\*/g);
          if (starMatches && starMatches.length % 2 === 1 && /\*\*\s*$/.test(cleaned)) {
            cleaned = cleaned.replace(/\*\*\s*$/, "");
          }

          // Clean extra spaces at line start or right after list/blockquote/heading prefixes while keeping indentation
          cleaned = cleaned
            .replace(/^(\s*(?:[-*+]|\d+\.|>|#{1,6})\s+) \*\*/, "$1**")
            .replace(/^ \*\*/, "**")
            .replace(/^(\s*)(.*)$/, (_m, indent: string, rest: string) => indent + rest.replace(/ {2,}/g, " "));
          return cleaned;
        })
        .join("\n");
    })
    .join("");
}

export const ChatMarkdown: React.FC<Props> = ({ content, className = "" }) => {
  const normalized = useMemo(() => normalizeChatMarkdown(content), [content]);
  return (
    <div className={`sonara-md-chat ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{normalized}</ReactMarkdown>
    </div>
  );
};
