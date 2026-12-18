from __future__ import annotations

import json
import logging
import re
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any, Literal

import httpx
from bs4 import BeautifulSoup
from langchain_core.tools import BaseTool, tool
from langgraph.prebuilt import ToolRuntime
from pydantic import BaseModel, Field

from domain.schemas import AgentQuestion, ProposedMVPlan, StylePalette
from services.agent_memory import append_user_memory_facts, load_user_memory_facts
from skills.registry import skill_registry


logger = logging.getLogger("mvfactory.agent.orchestrator.tools")

_HTTP_HEADERS = {"User-Agent": "SonaraMVOrchestrator/2.0 (music-research)"}
_BROWSER_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
}


# ---------------- Real Song Research Helpers ----------------

def _clean_song_query(raw: str) -> str:
    cleaned = re.sub(r"[《》「」『』\"'【】]", " ", raw or "")
    cleaned = re.sub(
        r"\b(原唱|歌手|是谁|歌词|创作背景|MV|纯代码|制作|首发信息|信息|故事)\b",
        " ",
        cleaned,
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(r"[、，,。！？!?/\\|]+", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned or raw.strip()


def _query_lrclib(query: str) -> list[dict[str, Any]]:
    try:
        resp = httpx.get(
            "https://lrclib.net/api/search",
            params={"q": query},
            headers=_HTTP_HEADERS,
            timeout=6.0,
        )
        if resp.status_code != 200:
            return []
        rows = resp.json()
        if not isinstance(rows, list):
            return []
        seen: set[tuple[str, str]] = set()
        results: list[dict[str, Any]] = []
        for item in rows:
            if not isinstance(item, dict):
                continue
            track = str(item.get("trackName") or "").strip()
            artist = str(item.get("artistName") or "").strip()
            lyrics = str(item.get("plainLyrics") or "").strip()
            key = (track.lower(), artist.lower())
            if not track or key in seen:
                continue
            seen.add(key)
            results.append(
                {
                    "track": track,
                    "artist": artist,
                    "album": str(item.get("albumName") or "").strip(),
                    "duration_sec": item.get("duration"),
                    "lyrics": lyrics[:2200],
                }
            )
            if len(results) >= 3:
                break
        return results
    except Exception as exc:
        logger.debug("lrclib_lookup_failed query=%s err=%s", query, type(exc).__name__)
        return []


def _query_itunes(query: str) -> list[dict[str, Any]]:
    for country in ("HK", "US", "CN"):
        try:
            resp = httpx.get(
                "https://itunes.apple.com/search",
                params={"term": query, "media": "music", "country": country, "limit": 4},
                headers=_HTTP_HEADERS,
                timeout=5.0,
            )
            if resp.status_code != 200:
                continue
            rows = resp.json().get("results") or []
            if not rows:
                continue
            return [
                {
                    "track": str(row.get("trackName") or "").strip(),
                    "artist": str(row.get("artistName") or "").strip(),
                    "album": str(row.get("collectionName") or "").strip(),
                    "genre": str(row.get("primaryGenreName") or "").strip(),
                    "release_date": str(row.get("releaseDate") or "")[:10],
                }
                for row in rows[:3]
            ]
        except Exception:
            continue
    return []


def _query_wikipedia(query: str) -> list[dict[str, str]]:
    hits: list[dict[str, str]] = []
    for lang in ("zh", "en"):
        try:
            resp = httpx.get(
                f"https://{lang}.wikipedia.org/w/api.php",
                params={
                    "action": "query",
                    "list": "search",
                    "srsearch": query,
                    "format": "json",
                    "srlimit": 2,
                },
                headers=_HTTP_HEADERS,
                timeout=5.0,
            )
            if resp.status_code != 200:
                continue
            rows = resp.json().get("query", {}).get("search") or []
            for row in rows[:2]:
                snippet = re.sub(r"<[^>]+>", "", str(row.get("snippet") or "")).strip()
                title = str(row.get("title") or "").strip()
                if title and snippet:
                    hits.append({"lang": lang, "title": title, "snippet": snippet[:280]})
            if hits:
                break
        except Exception:
            continue
    return hits


def _unwrap_ddg_url(href: str) -> str:
    if not href:
        return ""
    if "uddg=" in href:
        try:
            parsed = urllib.parse.urlparse(href)
            qs = urllib.parse.parse_qs(parsed.query)
            if qs.get("uddg"):
                return urllib.parse.unquote(qs["uddg"][0])
        except Exception:
            pass
    if href.startswith("//"):
        return f"https:{href}"
    return href


def _fetch_ddg_results(q: str, max_results: int) -> list[dict[str, str]]:
    results: list[dict[str, str]] = []
    try:
        resp = httpx.get(
            "https://html.duckduckgo.com/html/",
            params={"q": q},
            headers=_BROWSER_HEADERS,
            timeout=8.0,
            follow_redirects=True,
        )
        if resp.status_code == 200 and "result__a" in resp.text:
            soup = BeautifulSoup(resp.text, "lxml")
            for block in soup.select(".result"):
                a_tag = block.select_one(".result__a")
                snip_tag = block.select_one(".result__snippet")
                if not a_tag:
                    continue
                title = a_tag.get_text(" ", strip=True)
                snippet = snip_tag.get_text(" ", strip=True) if snip_tag else ""
                url = _unwrap_ddg_url(str(a_tag.get("href") or ""))
                if title and (snippet or url):
                    results.append({"title": title[:140], "snippet": snippet[:340], "url": url[:240]})
                if len(results) >= max_results:
                    break
    except Exception as exc:
        logger.debug("web_search_ddg_failed query=%s err=%s", q, type(exc).__name__)
    return results


def web_search_live(query: str, max_results: int = 6) -> dict[str, Any]:
    """
    Live real-time web search (DuckDuckGo HTML + BeautifulSoup lxml + automatic short-query retry + Wikipedia fallback).
    Supports Chinese & English queries cleanly with zero API key or CAPTCHA issues.
    """
    cleaned = re.sub(r"\s+", " ", (query or "")).strip()
    if not cleaned:
        return {"found": False, "query": "", "count": 0, "summary": "空搜索词", "results": [], "raw": ""}

    results = _fetch_ddg_results(cleaned, max_results)
    # Overly long keyword chains return 0 on DDG; retry once with the 3 most salient terms
    tokens = cleaned.split(" ")
    if not results and len(tokens) > 3:
        short_q = " ".join(tokens[:3])
        results = _fetch_ddg_results(short_q, max_results)
    if not results and len(tokens) > 2:
        shorter_q = " ".join(tokens[:2])
        results = _fetch_ddg_results(shorter_q, max_results)

    if not results:
        for hit in _query_wikipedia(" ".join(tokens[:2])):
            results.append(
                {
                    "title": f"{hit['title']} (Wikipedia)",
                    "snippet": hit["snippet"],
                    "url": f"https://{hit['lang']}.wikipedia.org/wiki/{urllib.parse.quote(hit['title'])}",
                }
            )

    lines: list[str] = []
    for idx, item in enumerate(results, start=1):
        lines.append(f"{idx}. **{item['title']}**\n   {item['snippet']}" + (f"\n   来源：{item['url']}" if item.get("url") else ""))

    summary = (
        f"命中 {len(results)} 条联网资料（如：{results[0]['title'][:36]}）"
        if results
        else f"未检索到关于「{cleaned}」的公开网页摘要"
    )
    return {
        "found": bool(results),
        "query": cleaned,
        "count": len(results),
        "summary": summary,
        "results": results,
        "raw": "\n".join(lines) if lines else f"联网搜索「{cleaned}」暂无直接结果。",
    }


def lookup_song_database(query: str) -> dict[str, Any]:
    """
    Query LRCLIB + iTunes + Live Web Search (song background, musical style/arrangement & lyric analysis)
    in parallel so the Agent gets BOTH exact lyrics/credits AND true musical/cultural context.
    """
    cleaned = _clean_song_query(query)
    if not cleaned:
        return {"found": False, "query": "", "track": "", "artist": "", "summary": "未提供有效歌名", "raw": ""}

    with ThreadPoolExecutor(max_workers=4) as pool:
        f_lrc = pool.submit(_query_lrclib, cleaned)
        f_itunes = pool.submit(_query_itunes, cleaned)
        f_web = pool.submit(web_search_live, f"{cleaned} 歌曲 原唱 曲风 编曲 创作背景 歌词解析", 5)
        f_wiki = pool.submit(_query_wikipedia, cleaned)
        lrc_hits = f_lrc.result()
        itunes_hits = f_itunes.result()
        web_res = f_web.result()
        wiki_hits = f_wiki.result()

    if not lrc_hits and " " in cleaned:
        short_q = cleaned.split(" ")[0]
        if len(short_q) >= 2:
            lrc_hits = _query_lrclib(short_q)

    primary_artist = (
        (lrc_hits[0]["artist"] if lrc_hits else "")
        or (itunes_hits[0]["artist"] if itunes_hits else "")
    )
    primary_track = (
        (lrc_hits[0]["track"] if lrc_hits else "")
        or (itunes_hits[0]["track"] if itunes_hits else "")
    )

    lines: list[str] = []
    if web_res.get("results"):
        lines.append("### 联网深度检索（曲风、编曲、创作背景与乐评赏析）")
        lines.append(web_res["raw"])

    if lrc_hits:
        lines.append("\n### 歌词与词曲制作信息（LRCLIB）")
        for idx, item in enumerate(lrc_hits[:2], start=1):
            dur = f"{int(item['duration_sec'])}s" if item.get("duration_sec") else ""
            lines.append(
                f"{idx}. 曲目：《{item['track']}》 | 原唱/歌手：{item['artist']}"
                + (f" | 专辑：{item['album']}" if item.get("album") else "")
                + (f" | 时长：{dur}" if dur else "")
            )
            if idx == 1 and item.get("lyrics"):
                lines.append("完整歌词（用于深度理解故事与核心意象）：\n" + item["lyrics"])

    if itunes_hits:
        lines.append("\n### 官方发行元数据（iTunes）")
        for item in itunes_hits[:3]:
            lines.append(
                f"- 《{item['track']}》 — {item['artist']}"
                + (f" | 专辑：{item['album']}" if item.get("album") else "")
                + (f" | 曲风：{item['genre']}" if item.get("genre") else "")
                + (f" | 发行：{item['release_date']}" if item.get("release_date") else "")
            )

    if wiki_hits and not web_res.get("results"):
        lines.append("\n### 百科背景线索")
        for item in wiki_hits[:2]:
            lines.append(f"- [{item['title']}] {item['snippet']}")

    found = bool(lrc_hits or itunes_hits or web_res.get("results") or wiki_hits)
    web_n = web_res.get("count", 0)
    if primary_track and primary_artist:
        detail_bits: list[str] = []
        if lrc_hits and lrc_hits[0].get("lyrics"):
            detail_bits.append("完整歌词")
        if web_n:
            detail_bits.append(f"{web_n} 条联网解析")
        short_summary = f"《{primary_track}》— {primary_artist}" + (
            f"（已获取 {' + '.join(detail_bits)}）" if detail_bits else "（已获取发行元数据）"
        )
    elif web_n:
        short_summary = f"联网命中 {web_n} 条相关曲目资料"
    elif wiki_hits:
        short_summary = f"找到百科线索：{wiki_hits[0]['title']}"
    else:
        short_summary = f"公开曲库与联网未直接命中「{cleaned}」，将结合音乐知识推理"

    return {
        "found": found,
        "query": cleaned,
        "track": primary_track,
        "artist": primary_artist,
        "summary": short_summary,
        "raw": "\n".join(lines) if lines else f"公开曲库与联网未命中「{cleaned}」，可能是独立/原创或新曲，请结合音乐知识分析。",
    }


def sanitize_palette(raw_palette: Any, fallback: dict[str, Any] | None = None) -> dict[str, str]:
    base = StylePalette().model_dump()
    for source in (fallback, raw_palette):
        if isinstance(source, dict):
            for k in base:
                val = str(source.get(k) or "").strip()
                if re.fullmatch(r"#[0-9A-Fa-f]{6}", val):
                    base[k] = val.upper()
    return base


# ---------------- Typed Context injected via LangGraph ToolRuntime ----------------

@dataclass
class OrchestratorRuntimeContext:
    owner: str
    system_prompt: str = ""
    audio_context: str = ""
    available_skills_text: str = ""
    checkpoint_summary: str = ""
    compacted_upto: int = 0
    explicit_skill_block: str = ""
    plan_state: dict[str, Any] = field(default_factory=dict)
    ready_for_approval: bool = False
    pending_questions: list[dict[str, Any]] = field(default_factory=list)
    tool_traces: list[dict[str, Any]] = field(default_factory=list)
    visible_skills_loaded: list[dict[str, str]] = field(default_factory=list)


# ---------------- Pydantic Schemas for LangChain 1.2 @tool ----------------

class PaletteInput(BaseModel):
    background: str | None = Field(default=None, description="6位十六进制背景色，如 #081226")
    primary: str | None = Field(default=None, description="6位十六进制主色")
    secondary: str | None = Field(default=None, description="6位十六进制辅色")
    accent: str | None = Field(default=None, description="6位十六进制高潮点缀色")
    text: str | None = Field(default=None, description="6位十六进制文字色")


class QuickOptionItem(BaseModel):
    id: str = Field(description="问题简短唯一标识")
    question: str = Field(description="简洁清晰的决策问题")
    options: list[str] = Field(description="2~4 个有真实差异的原创选项")


# ---------------- Genuine LangChain 1.2 @tool Definitions using ToolRuntime ----------------

@tool("web_search")
def web_search_tool(query: str, runtime: ToolRuntime[OrchestratorRuntimeContext]) -> str:
    """实时联网搜索工具：用于查询歌曲真实曲风、编曲节奏、官方 MV 风格或创作背景。请使用简洁的 2~4 个关键词（词太多反而搜不到）；若 `lookup_song_info` 已拿到足够资料，最多再补搜 1 次即可。"""
    ctx = runtime.context
    res = web_search_live(query, max_results=6)
    ctx.tool_traces.append(
        {
            "tool": "web_search",
            "label": f"联网搜索：{res.get('query') or query}",
            "result": res["summary"],
            "ok": bool(res.get("found")),
        }
    )
    return str(res["raw"])


@tool("lookup_song_info")
def lookup_song_info_tool(query: str, runtime: ToolRuntime[OrchestratorRuntimeContext]) -> str:
    """检索真实音乐数据库、歌词库并同步联网检索曲风编曲与创作背景，获取原唱歌手、词曲作者、发行信息、完整歌词与深度乐评解析。每当用户提及尚未查证的歌曲时应第一时间调用。"""
    ctx = runtime.context
    info = lookup_song_database(query)
    ctx.tool_traces.append(
        {
            "tool": "lookup_song_info",
            "label": f"检索曲目《{info.get('query') or query}》",
            "result": info["summary"],
            "ok": bool(info.get("found")),
        }
    )
    if info.get("track") and (not ctx.plan_state.get("title") or ctx.plan_state.get("title") == "Untitled MV"):
        ctx.plan_state["title"] = info["track"]
    if info.get("artist") and not ctx.plan_state.get("artist"):
        ctx.plan_state["artist"] = info["artist"]
        ctx.plan_state["song_confirmed"] = True
    return str(info["raw"])


@tool("update_creative_blueprint")
def update_creative_blueprint_tool(
    runtime: ToolRuntime[OrchestratorRuntimeContext],
    title: str | None = None,
    artist: str | None = None,
    song_version: str | None = None,
    song_genre: str | None = None,
    song_story: str | None = None,
    song_theme: str | None = None,
    chorus_hook: str | None = None,
    song_confirmed: bool | None = None,
    style_name: str | None = None,
    visual_prompt: str | None = None,
    lyric_style: str | None = None,
    motion_style: str | None = None,
    render_mode: Literal["pure_code", "hybrid_image"] | None = None,
    aspect_ratio: Literal["16:9", "9:16", "1:1"] | None = None,
    fps: Literal[24, 30, 60] | None = None,
    palette: PaletteInput | None = None,
    beat_reactivity: float | None = None,
    scenes_outline: list[str] | None = None,
    ready_for_approval: bool | None = None,
) -> str:
    """同步更新当前会话的原创 MV 创作蓝图（歌曲真实故事、原创视觉方向、原创歌词排版与动效理念、镜头转场语言、色板、以及聊透后的完整分镜大纲）。所有视觉/排版/转场描述均为自由原创推理，禁止套模板。"""
    ctx = runtime.context
    merged = dict(ctx.plan_state or {})
    scalars = {
        "title": title,
        "artist": artist,
        "song_version": song_version,
        "song_genre": song_genre,
        "song_story": song_story,
        "song_theme": song_theme,
        "chorus_hook": chorus_hook,
        "style_name": style_name,
        "visual_prompt": visual_prompt,
        "lyric_style": lyric_style,
        "motion_style": motion_style,
    }
    for key, val in scalars.items():
        if val is not None and str(val).strip():
            merged[key] = str(val).strip()
    if song_confirmed is not None:
        merged["song_confirmed"] = song_confirmed
    if render_mode is not None:
        merged["render_mode"] = render_mode
    if aspect_ratio is not None:
        merged["aspect_ratio"] = aspect_ratio
    if fps is not None:
        merged["fps"] = int(fps)
    if beat_reactivity is not None:
        merged["beat_reactivity"] = max(0.0, min(1.0, float(beat_reactivity)))
    if palette is not None:
        pal_dict = palette.model_dump(exclude_none=True) if isinstance(palette, PaletteInput) else dict(palette)
        merged["palette"] = sanitize_palette(pal_dict, merged.get("palette"))
    if scenes_outline is not None:
        merged["scenes_outline"] = [str(s).strip() for s in scenes_outline if str(s).strip()]

    validated = ProposedMVPlan.model_validate(
        {
            **merged,
            "palette": sanitize_palette(merged.get("palette")),
        }
    )
    ctx.plan_state = validated.model_dump()
    if ready_for_approval is not None:
        ctx.ready_for_approval = bool(ready_for_approval)

    scenes_n = len(ctx.plan_state.get("scenes_outline") or [])
    summary_parts: list[str] = []
    if ctx.plan_state.get("title") and ctx.plan_state["title"] != "Untitled MV":
        summary_parts.append(f"《{ctx.plan_state['title']}》")
    if ctx.plan_state.get("artist"):
        summary_parts.append(str(ctx.plan_state["artist"]))
    if scenes_n > 0:
        summary_parts.append(f"{scenes_n} 幕分镜")
    elif ctx.plan_state.get("style_name"):
        summary_parts.append(str(ctx.plan_state["style_name"]))

    ctx.tool_traces.append(
        {
            "tool": "update_creative_blueprint",
            "label": "更新原创 MV 蓝图",
            "result": " · ".join(summary_parts) or "已同步创作方案",
            "ok": True,
        }
    )
    return json.dumps(
        {
            "ok": True,
            "ready_for_approval": ctx.ready_for_approval,
            "scenes_count": scenes_n,
            "note": "蓝图已同步；请在最终答复中清晰自然地向创作者分享你对歌曲原唱、故事与原创视觉构想的解读。",
        },
        ensure_ascii=False,
    )


@tool("offer_quick_options")
def offer_quick_options_tool(
    questions: list[QuickOptionItem],
    runtime: ToolRuntime[OrchestratorRuntimeContext],
) -> str:
    """可选：在回复末尾向用户呈现 1~2 个高价值的快速点选卡片，帮助用户省力表态。纯开放对话或已进入最终分镜批准阶段时不要调用。"""
    ctx = runtime.context
    parsed: list[dict[str, Any]] = []
    for item in questions[:3]:
        q_item = item if isinstance(item, QuickOptionItem) else QuickOptionItem.model_validate(item)
        opts = [o.strip() for o in q_item.options if o.strip()][:5]
        if q_item.question.strip() and opts:
            q_obj = AgentQuestion(
                id=q_item.id.strip() or f"q_{len(parsed) + 1}",
                question=q_item.question.strip(),
                options=opts,
            )
            parsed.append(q_obj.model_dump())
    ctx.pending_questions = parsed
    return json.dumps({"ok": True, "options_rendered": len(parsed)}, ensure_ascii=False)


@tool("read_agent_skill")
def read_agent_skill_tool(skill_name: str, runtime: ToolRuntime[OrchestratorRuntimeContext]) -> str:
    """按需读取某项已启用的 Markdown (.md) Agent Skill 全文指南。"""
    ctx = runtime.context
    clean = skill_name.strip().lstrip("/")
    entry = skill_registry.get(clean)
    if entry is None or not entry.enabled or entry.hidden:
        return f"未找到已启用的技能 {clean}"
    if not any(x["skill"] == entry.name for x in ctx.visible_skills_loaded):
        ctx.visible_skills_loaded.append(
            {
                "agent": "sonara_orchestrator_agent",
                "skill": entry.name,
                "version": entry.version,
                "hash": entry.content_hash,
                "reason": "langchain_tool_read",
            }
        )
    ctx.tool_traces.append(
        {
            "tool": "read_agent_skill",
            "label": f"查阅技能 /{entry.name}",
            "result": entry.description[:80],
            "ok": True,
        }
    )
    return f"# Skill: /{entry.name}\n\n{entry.body}"


@tool("save_creator_memory")
def save_creator_memory_tool(fact: str, runtime: ToolRuntime[OrchestratorRuntimeContext]) -> str:
    """将用户在对话中流露出的稳定长期审美、画幅或渲染偏好保存到跨会话记忆（LangGraph Store + .md 记忆文件）中。"""
    ctx = runtime.context
    clean = fact.strip()
    if not clean:
        return json.dumps({"ok": False, "error": "empty fact"})
    facts = append_user_memory_facts(ctx.owner, [clean])
    if runtime.store is not None:
        namespace = ("creator_memory", ctx.owner or "director")
        runtime.store.put(namespace, f"fact_{len(facts):03d}", {"fact": clean})
    ctx.tool_traces.append(
        {
            "tool": "save_creator_memory",
            "label": "沉淀长期记忆",
            "result": clean[:90],
            "ok": True,
        }
    )
    return json.dumps({"ok": True, "saved": clean}, ensure_ascii=False)


@tool("recall_creator_memory")
def recall_creator_memory_tool(runtime: ToolRuntime[OrchestratorRuntimeContext]) -> str:
    """从 LangGraph 跨会话记忆库读取该创作者历史上沉淀的审美与制作偏好。"""
    ctx = runtime.context
    items: list[str] = []
    if runtime.store is not None:
        namespace = ("creator_memory", ctx.owner or "director")
        for row in runtime.store.search(namespace, limit=30):
            fact = str((row.value or {}).get("fact") or "").strip()
            if fact and fact not in items:
                items.append(fact)
    if not items:
        items = load_user_memory_facts(ctx.owner)
    if not items:
        return "暂无历史跨会话记忆。"
    return "\n".join(f"- {f}" for f in items)


ORCHESTRATOR_AGENT_TOOLS: list[BaseTool] = [
    lookup_song_info_tool,
    web_search_tool,
    update_creative_blueprint_tool,
    offer_quick_options_tool,
    read_agent_skill_tool,
    save_creator_memory_tool,
    recall_creator_memory_tool,
]


def build_orchestrator_tools(_ctx: OrchestratorRuntimeContext | None = None) -> list[BaseTool]:
    """Return the canonical LangChain 1.2 @tool list (context is injected via LangGraph ToolRuntime)."""
    return list(ORCHESTRATOR_AGENT_TOOLS)
