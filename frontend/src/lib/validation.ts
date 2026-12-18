import type { StyleProfileInput } from "./types";

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
const SKILL_SLUG_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const LRC_TAG_RE = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
const ALLOWED_AUDIO_EXTS = [".wav", ".mp3", ".flac", ".m4a", ".ogg", ".aac"];
const MAX_AUDIO_BYTES = 80 * 1024 * 1024;
const MAX_SKILL_BYTES = 128 * 1024;

export function isValidHexColor(value: string): boolean {
  return HEX_COLOR_RE.test(value.trim());
}

export function validateAudioFile(file: File): string | null {
  const lower = file.name.toLowerCase();
  if (!ALLOWED_AUDIO_EXTS.some((ext) => lower.endsWith(ext))) {
    return `不支持的音频格式（仅支持 ${ALLOWED_AUDIO_EXTS.join(" / ")}）`;
  }
  if (file.size === 0) {
    return "音频文件为空，请重新选择";
  }
  if (file.size > MAX_AUDIO_BYTES) {
    return "音频文件超过 80 MB 限制";
  }
  return null;
}

export function validateSkillFile(file: File): string | null {
  const lower = file.name.toLowerCase();
  if (![".md", ".markdown", ".skill", ".txt"].some((ext) => lower.endsWith(ext))) {
    return "仅支持导入 .md / .markdown（兼容 .skill / .txt）格式的 Agent Skill 文档";
  }
  if (file.size === 0) {
    return "Skill 文件为空";
  }
  if (file.size > MAX_SKILL_BYTES) {
    return "Skill 文件不能超过 128 KB";
  }
  return null;
}

export interface LyricsAnalysis {
  mode: "empty" | "lrc" | "plain";
  lineCount: number;
  warnings: string[];
}

export function analyzeLyricsText(text: string): LyricsAnalysis {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    return { mode: "empty", lineCount: 0, warnings: [] };
  }

  let lrcMatches = 0;
  let prevTime = -1;
  const warnings: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const matches = Array.from(line.matchAll(LRC_TAG_RE));
    if (matches.length > 0) {
      lrcMatches++;
      const m = matches[0];
      const sec = Number(m[1]) * 60 + Number(m[2]) + Number(m[3] || 0) / Math.pow(10, (m[3] || "0").length);
      if (Number(m[2]) >= 60) {
        warnings.push(`第 ${i + 1} 行时间轴秒数超出 59：${m[0]}`);
      }
      if (prevTime >= 0 && sec < prevTime) {
        warnings.push(`第 ${i + 1} 行时间轴早于上一行（建议按时间升序排列）`);
      }
      prevTime = sec;
    } else if (line.includes("[") && line.includes("]")) {
      warnings.push(`第 ${i + 1} 行疑似包含无效时间轴标记（标准格式为 [mm:ss.xx]）`);
    }
  }

  if (text.length > 20000) {
    warnings.push("歌词长度超过 20,000 字符上限");
  }

  return {
    mode: lrcMatches > 0 ? "lrc" : "plain",
    lineCount: lines.length,
    warnings: warnings.slice(0, 3),
  };
}

export function validateStyleForm(form: StyleProfileInput): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!form.name.trim()) {
    errors.name = "请输入风格名称";
  } else if (form.name.trim().length > 160) {
    errors.name = "风格名称不能超过 160 字";
  }

  if (form.visual_prompt.trim().length < 3) {
    errors.visual_prompt = "视觉描述 Prompt 至少需要 3 个字符";
  } else if (form.visual_prompt.length > 4000) {
    errors.visual_prompt = "视觉描述不能超过 4000 字符";
  }

  for (const key of ["background", "primary", "secondary", "accent", "text"] as const) {
    if (!isValidHexColor(form.palette[key])) {
      errors[`palette.${key}`] = `色值 ${key} 必须是标准 #RRGGBB`;
    }
  }

  if (form.code_directives.length > 4000) {
    errors.code_directives = "代码指令不能超过 4000 字符";
  }
  return errors;
}

export function validateSkillForm(form: {
  name: string;
  version: string;
  description: string;
  body: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!SKILL_SLUG_RE.test(form.name.trim())) {
    errors.name = "Skill 标识名只能包含字母、数字、下划线或连字符（1-80 字符）";
  }
  if (!form.version.trim() || form.version.length > 32) {
    errors.version = "请输入有效版本号（例如 1.0.0）";
  }
  if (!form.description.trim() || form.description.length > 400) {
    errors.description = "请输入 1-400 字的触发描述";
  }
  if (!form.body.trim()) {
    errors.body = "Skill Markdown 正文不能为空";
  } else if (form.body.length > 32000) {
    errors.body = "Skill 正文不能超过 32,000 字符";
  }
  return errors;
}

export function validateJobForm(params: {
  title: string;
  hasAudio: boolean;
  audioDurationSec?: number;
  lyricsText: string;
  inlineStyle?: StyleProfileInput | null;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!params.hasAudio) {
    errors.audio = "请先上传歌曲音频文件";
  }
  if (params.audioDurationSec && params.audioDurationSec > 600) {
    errors.audio = `音频时长 ${Math.round(params.audioDurationSec)}s 超过 600s 上限`;
  }
  if (!params.title.trim()) {
    errors.title = "请输入歌曲名称";
  } else if (params.title.trim().length > 200) {
    errors.title = "歌曲名称不能超过 200 字";
  }
  if (params.lyricsText.length > 20000) {
    errors.lyrics = "歌词不能超过 20,000 字符";
  }
  if (params.inlineStyle) {
    const styleErrors = validateStyleForm(params.inlineStyle);
    for (const [k, v] of Object.entries(styleErrors)) {
      if (k !== "name") {
        errors[`style.${k}`] = v;
      }
    }
  }
  return errors;
}
