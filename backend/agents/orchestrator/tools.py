from __future__ import annotations

import json
import logging
import re
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

import httpx
from bs4 import BeautifulSoup
from langchain_core.tools import BaseTool, tool
from langgraph.prebuilt import ToolRuntime
from pydantic import BaseModel, Field

from domain.schemas import (
    AgentQuestion,
    ProposedMVPlan,
    StylePalette,
    TimelineKeyframe,
    TimelineSceneDraft,
)
from services.agent_memory import append_user_memory_facts, load_user_memory_facts
from services.audio_analysis import analyze_audio_file
from skills.registry import skill_registry


logger = logging.getLogger("mvfactory.agent.orchestrator.tools")

_HTTP_HEADERS = {"User-Agent": "SonaraMVOrchestrator/2.0 (music-research)"}
_BROWSER_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
}


# ---------------- Real Song Research Helpers ----------------

_NOISE_TOKENS_RE = re.compile(
    r"(?:site:\S+|"
    r"正式发行歌曲|正式發行歌曲|歌词逐行时间轴|歌詞逐行時間軸|完整时间轴歌词|完整時間軸歌詞|"
    r"歌曲版本|正式发行|正式發行|创作背景|創作背景|歌词解析|歌詞解析|完整歌词|完整歌詞|"
    r"时间轴|時間軸|总时长|總時長|首发信息|首發信息|背景资料|背景資料|"
    r"原唱|歌手|是谁|是誰|歌词|歌詞|词曲|詞曲|编曲|編曲|曲风|曲風|节奏|節奏|"
    r"发行|發行|时长|時長|完整|逐行|乐评|樂評|解析|故事|歌曲|单曲|單曲|制作|製作|纯代码|純代碼|版本|信息|MV)",
    flags=re.IGNORECASE,
)


def _clean_song_query(raw: str) -> str:
    cleaned = re.sub(r"[《》「」『』\"'【】()（）]", " ", raw or "")
    cleaned = _NOISE_TOKENS_RE.sub(" ", cleaned)
    cleaned = re.sub(r"[、，,。！？!?/\\|]+", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned or raw.strip()


_SEARCH_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_SEARCH_CACHE_TTL_SEC = 300.0


def format_timecode(sec: float) -> str:
    safe = max(0.0, float(sec))
    mins = int(safe // 60)
    rem = safe - mins * 60
    return f"{mins:02d}:{rem:04.1f}"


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
        # Prefer entries that include syncedLyrics so we get exact [mm:ss.xxx] timestamps
        rows = sorted(
            [r for r in rows if isinstance(r, dict)],
            key=lambda r: (0 if r.get("syncedLyrics") else 1, 0 if r.get("plainLyrics") else 1),
        )
        seen: set[tuple[str, str]] = set()
        results: list[dict[str, Any]] = []
        for item in rows:
            track = str(item.get("trackName") or "").strip()
            artist = str(item.get("artistName") or "").strip()
            plain_lyrics = str(item.get("plainLyrics") or "").strip()
            synced_lyrics = str(item.get("syncedLyrics") or "").strip()
            key = (track.lower(), artist.lower())
            if not track or key in seen:
                continue
            seen.add(key)
            results.append(
                {
                    "track": track,
                    "artist": artist,
                    "album": str(item.get("albumName") or "").strip(),
                    "duration_sec": float(item.get("duration") or 0.0),
                    "lyrics": plain_lyrics[:2400],
                    "synced_lyrics": synced_lyrics[:3600],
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
    clean_q = re.sub(r"[\"']", "", query or "").strip()
    if not clean_q:
        return hits
    for lang in ("zh", "en"):
        try:
            resp = httpx.get(
                f"https://{lang}.wikipedia.org/w/api.php",
                params={
                    "action": "query",
                    "list": "search",
                    "srsearch": clean_q,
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
                if title:
                    extract = snippet[:320]
                    try:
                        ext_r = httpx.get(
                            f"https://{lang}.wikipedia.org/w/api.php",
                            params={
                                "action": "query",
                                "prop": "extracts",
                                "exintro": 1,
                                "explaintext": 1,
                                "titles": title,
                                "format": "json",
                            },
                            headers=_HTTP_HEADERS,
                            timeout=4.0,
                        )
                        if ext_r.status_code == 200:
                            pages = ext_r.json().get("query", {}).get("pages") or {}
                            for p in pages.values():
                                intro = str(p.get("extract") or "").strip()
                                if intro:
                                    extract = intro[:480]
                                    break
                    except Exception:
                        pass
                    if extract:
                        hits.append({"lang": lang, "title": title, "snippet": extract})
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


def _fetch_ddg_results(q: str, max_results: int) -> tuple[list[dict[str, str]], bool]:
    """Returns (results, throttled). Stops immediately without retrying if DDG returns 202/429."""
    results: list[dict[str, str]] = []
    try:
        resp = httpx.get(
            "https://html.duckduckgo.com/html/",
            params={"q": q},
            headers=_BROWSER_HEADERS,
            timeout=7.0,
            follow_redirects=True,
        )
        if resp.status_code in {202, 429, 403}:
            return [], True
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
    return results, False


def web_search_live(query: str, max_results: int = 6) -> dict[str, Any]:
    """
    Live real-time web search (DuckDuckGo HTML + BeautifulSoup lxml + Wikipedia intro extract fallback + TTL cache).
    Stops cleanly without burst retries if DDG throttles (202/429).
    """
    import time as _time

    cleaned = re.sub(r"\s+", " ", re.sub(r"site:\S+", " ", query or "")).strip()
    if not cleaned:
        return {"found": False, "query": "", "count": 0, "summary": "空搜索词", "results": [], "raw": ""}

    cache_key = f"web:{cleaned.lower()}"
    cached = _SEARCH_CACHE.get(cache_key)
    if cached and (_time.time() - cached[0]) < _SEARCH_CACHE_TTL_SEC:
        return cached[1]

    results, throttled = _fetch_ddg_results(cleaned, max_results)
    tokens = cleaned.split(" ")
    if not results and not throttled and len(tokens) > 3:
        results, throttled = _fetch_ddg_results(" ".join(tokens[:3]), max_results)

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
        lines.append(
            f"{idx}. **{item['title']}**\n   {item['snippet']}"
            + (f"\n   来源：{item['url']}" if item.get("url") else "")
        )

    if results:
        summary = f"命中 {len(results)} 条联网资料（如：{results[0]['title'][:36]}）"
        raw_out = "\n".join(lines)
    elif throttled:
        summary = "外部网页搜索暂时限流，已跳过重试"
        raw_out = (
            f"外部搜索引擎对「{cleaned}」暂时限流，**请勿重复调用 web_search 重试**；"
            "请直接基于已获取的曲库歌词、时间轴、百科与你自身的音乐知识推进回答。"
        )
    else:
        summary = f"未检索到关于「{cleaned}」的公开网页摘要"
        raw_out = (
            f"联网搜索「{cleaned}」暂无直接结果，**请勿反复换词重复搜索**，直接结合已有资料与音乐知识继续对话。"
        )

    payload = {
        "found": bool(results),
        "query": cleaned,
        "count": len(results),
        "summary": summary,
        "results": results,
        "raw": raw_out,
    }
    _SEARCH_CACHE[cache_key] = (_time.time(), payload)
    return payload


def _lookup_lrclib_smart(cleaned: str) -> list[dict[str, Any]]:
    hits = _query_lrclib(cleaned)
    if hits:
        return hits
    tokens = [t.strip() for t in cleaned.split(" ") if len(t.strip()) >= 2]
    tokens_sorted = sorted(
        tokens,
        key=lambda t: (0 if re.search(r"[\u4e00-\u9fff]", t) else 1, -len(t)),
    )
    for tok in tokens_sorted[:3]:
        if tok != cleaned:
            hits = _query_lrclib(tok)
            if hits:
                return hits
    return []


def lookup_song_database(query: str) -> dict[str, Any]:
    """
    Query LRCLIB + iTunes + Live Web Search (song background, musical style/arrangement & lyric analysis)
    in parallel so the Agent gets BOTH exact lyrics/credits AND true musical/cultural context.
    """
    import time as _time

    cleaned = _clean_song_query(query)
    if not cleaned:
        return {"found": False, "query": "", "track": "", "artist": "", "summary": "未提供有效歌名", "raw": ""}

    cache_key = f"song:{cleaned.lower()}"
    cached = _SEARCH_CACHE.get(cache_key)
    if cached and (_time.time() - cached[0]) < _SEARCH_CACHE_TTL_SEC:
        return cached[1]

    with ThreadPoolExecutor(max_workers=4) as pool:
        f_lrc = pool.submit(_lookup_lrclib_smart, cleaned)
        f_itunes = pool.submit(_query_itunes, cleaned)
        f_web = pool.submit(web_search_live, f"{cleaned} 歌曲 创作背景 曲风", 5)
        f_wiki = pool.submit(_query_wikipedia, cleaned)
        lrc_hits = f_lrc.result()
        itunes_hits = f_itunes.result()
        web_res = f_web.result()
        wiki_hits = f_wiki.result()

    if not itunes_hits and lrc_hits and lrc_hits[0].get("track"):
        itunes_hits = _query_itunes(lrc_hits[0]["track"])

    primary_artist = (
        (lrc_hits[0]["artist"] if lrc_hits else "")
        or (itunes_hits[0]["artist"] if itunes_hits else "")
    )
    primary_track = (
        (lrc_hits[0]["track"] if lrc_hits else "")
        or (itunes_hits[0]["track"] if itunes_hits else "")
    )

    primary_duration = float(lrc_hits[0].get("duration_sec") or 0.0) if lrc_hits else 0.0
    primary_synced_lrc = str(lrc_hits[0].get("synced_lyrics") or "").strip() if lrc_hits else ""

    lines: list[str] = []
    if web_res.get("results"):
        lines.append("### 联网深度检索（曲风、编曲、创作背景与乐评赏析）")
        lines.append(web_res["raw"])

    if lrc_hits:
        lines.append("\n### 歌词、时长与精确时间轴（LRCLIB）")
        for idx, item in enumerate(lrc_hits[:2], start=1):
            dur_val = float(item.get("duration_sec") or 0.0)
            dur = f"{dur_val:.1f}s ({format_timecode(dur_val)})" if dur_val > 0 else ""
            lines.append(
                f"{idx}. 曲目：《{item['track']}》 | 原唱/歌手：{item['artist']}"
                + (f" | 专辑：{item['album']}" if item.get("album") else "")
                + (f" | 总时长：{dur}" if dur else "")
            )
            if idx == 1:
                if item.get("synced_lyrics"):
                    lines.append("精确带时间码歌词（用于故事梳理与后续分镜/转场/关键帧精确卡点）：\n" + item["synced_lyrics"])
                elif item.get("lyrics"):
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
        if primary_synced_lrc:
            detail_bits.append("带时间轴歌词")
        elif lrc_hits and lrc_hits[0].get("lyrics"):
            detail_bits.append("完整歌词")
        if primary_duration > 0:
            detail_bits.append(format_timecode(primary_duration))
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

    payload = {
        "found": found,
        "query": cleaned,
        "track": primary_track,
        "artist": primary_artist,
        "duration_sec": primary_duration,
        "synced_lyrics": primary_synced_lrc,
        "summary": short_summary,
        "raw": "\n".join(lines) if lines else f"公开曲库与联网未命中「{cleaned}」，请勿反复重复查询，直接结合音乐知识推进分析。",
    }
    _SEARCH_CACHE[cache_key] = (_time.time(), payload)
    return payload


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
    audio_file_path: str = ""
    lyrics_text: str = ""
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
    if info.get("duration_sec") and not ctx.plan_state.get("duration_sec"):
        ctx.plan_state["duration_sec"] = round(float(info["duration_sec"]), 2)
    if info.get("synced_lyrics") and not ctx.plan_state.get("synced_lyrics_lrc"):
        ctx.plan_state["synced_lyrics_lrc"] = str(info["synced_lyrics"])
    return str(info["raw"])


@tool("inspect_uploaded_audio_timeline")
def inspect_uploaded_audio_timeline_tool(runtime: ToolRuntime[OrchestratorRuntimeContext]) -> str:
    """分析用户已上传音频文件的精确声学时间轴（总时长、BPM、段落起止时间码、重拍与能量峰值），以便把分镜、转场和关键帧精确卡死在音频时间轴上。"""
    ctx = runtime.context
    if not ctx.audio_file_path or not Path(ctx.audio_file_path).is_file():
        return json.dumps(
            {
                "audio_uploaded": False,
                "note": "用户尚未上传本地音频文件，请直接以 lookup_song_info 获取的精确 [mm:ss.xxx] 时间轴歌词与歌曲总时长来精确排布分镜/转场/关键帧时间码。",
            },
            ensure_ascii=False,
        )
    bp = analyze_audio_file(Path(ctx.audio_file_path), ctx.lyrics_text or str(ctx.plan_state.get("synced_lyrics_lrc") or ""))
    ctx.plan_state["duration_sec"] = round(bp.duration_sec, 2)
    sections_summary = [
        {
            "label": sec.label,
            "start_sec": round(sec.start_sec, 2),
            "end_sec": round(sec.end_sec, 2),
            "timecode_range": f"{format_timecode(sec.start_sec)} - {format_timecode(sec.end_sec)}",
            "avg_energy": round(sec.avg_energy, 3),
            "peak_energy": round(sec.peak_energy, 3),
        }
        for sec in bp.sections
    ]
    ctx.tool_traces.append(
        {
            "tool": "inspect_uploaded_audio_timeline",
            "label": "解析上传音频精确时间轴",
            "result": f"{format_timecode(bp.duration_sec)} · {round(bp.bpm)} BPM · {len(bp.sections)} 个音乐段落",
            "ok": True,
        }
    )
    return json.dumps(
        {
            "audio_uploaded": True,
            "duration_sec": round(bp.duration_sec, 2),
            "duration_timecode": format_timecode(bp.duration_sec),
            "bpm": round(bp.bpm, 1),
            "sections": sections_summary,
            "downbeat_sample_sec": [round(t, 2) for t in bp.downbeat_times[:36]],
            "lyrics_count": len(bp.lyrics),
        },
        ensure_ascii=False,
    )


@tool("update_creative_blueprint")
def update_creative_blueprint_tool(
    runtime: ToolRuntime[OrchestratorRuntimeContext],
    title: str | None = None,
    artist: str | None = None,
    duration_sec: float | None = None,
    song_version: str | None = None,
    song_genre: str | None = None,
    song_story: str | None = None,
    song_theme: str | None = None,
    chorus_hook: str | None = None,
    song_confirmed: bool | None = None,
    story_confirmed: bool | None = None,
    style_name: str | None = None,
    visual_prompt: str | None = None,
    lyric_style: str | None = None,
    motion_style: str | None = None,
    render_mode: Literal["pure_code", "hybrid_image"] | None = None,
    aspect_ratio: Literal["16:9", "9:16", "1:1"] | None = None,
    fps: Literal[24, 30, 60] | None = None,
    palette: PaletteInput | None = None,
    beat_reactivity: float | None = None,
    timeline_storyboard: list[TimelineSceneDraft] | None = None,
    scenes_outline: list[str] | None = None,
    ready_for_approval: bool | None = None,
) -> str:
    """同步更新原创 MV 创作蓝图。阶段1只沉淀歌曲真实故事与意境（保持 timeline_storyboard 为空、story_confirmed=false）；阶段2当用户确认故事与意境后，必须提供精确卡在时间轴上的 timeline_storyboard（含每幕 start_sec/end_sec、关键帧 keyframes 时间点、以及入场/出场转场）并设 ready_for_approval=true 供用户最后澄清确认。"""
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
    if duration_sec is not None and duration_sec > 0:
        merged["duration_sec"] = round(float(duration_sec), 2)
    if song_confirmed is not None:
        merged["song_confirmed"] = song_confirmed
    if story_confirmed is not None:
        merged["story_confirmed"] = story_confirmed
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

    timeline_warnings: list[str] = []
    if timeline_storyboard is not None:
        normalized_scenes: list[dict[str, Any]] = []
        derived_outline: list[str] = []
        for idx, raw_scene in enumerate(timeline_storyboard, start=1):
            sc = raw_scene if isinstance(raw_scene, TimelineSceneDraft) else TimelineSceneDraft.model_validate(raw_scene)
            s_sec = round(max(0.0, float(sc.start_sec)), 2)
            e_sec = round(max(s_sec, float(sc.end_sec)), 2)
            if e_sec <= s_sec:
                timeline_warnings.append(f"第 {idx} 幕 {sc.title} 的 end_sec 必须大于 start_sec")
            tc_range = sc.timecode_range.strip() or f"{format_timecode(s_sec)} - {format_timecode(e_sec)}"
            norm_kfs: list[dict[str, Any]] = []
            for kf in sc.keyframes:
                kf_obj = kf if isinstance(kf, TimelineKeyframe) else TimelineKeyframe.model_validate(kf)
                kf_t = round(max(0.0, float(kf_obj.time_sec)), 2)
                if kf_t < s_sec - 0.5 or kf_t > e_sec + 0.5:
                    timeline_warnings.append(f"第 {idx} 幕关键帧 {format_timecode(kf_t)} 超出本幕时间范围 {tc_range}")
                norm_kfs.append(
                    TimelineKeyframe(
                        time_sec=kf_t,
                        timecode=kf_obj.timecode.strip() or format_timecode(kf_t),
                        visual_moment=kf_obj.visual_moment.strip(),
                        lyric_cue=kf_obj.lyric_cue.strip(),
                    ).model_dump()
                )
            scene_dict = TimelineSceneDraft(
                scene_id=sc.scene_id.strip() or f"scene_{idx:02d}",
                section_label=sc.section_label.strip() or f"Scene {idx}",
                title=sc.title.strip(),
                start_sec=s_sec,
                end_sec=e_sec,
                timecode_range=tc_range,
                lyric_range=sc.lyric_range.strip(),
                visual_design=sc.visual_design.strip(),
                keyframes=[TimelineKeyframe.model_validate(k) for k in norm_kfs],
                transition_in=sc.transition_in.strip(),
                transition_out=sc.transition_out.strip(),
                camera_motion=sc.camera_motion.strip(),
                lyric_design=sc.lyric_design.strip(),
            ).model_dump()
            normalized_scenes.append(scene_dict)
            kf_summary = f" · {len(norm_kfs)} 关键帧" if norm_kfs else ""
            derived_outline.append(
                f"[{tc_range}] {scene_dict['section_label']} · {scene_dict['title']}{kf_summary} — {scene_dict['visual_design'][:72]}"
            )
        merged["timeline_storyboard"] = normalized_scenes
        merged["scenes_outline"] = derived_outline
        if normalized_scenes:
            merged["story_confirmed"] = True
    elif scenes_outline is not None:
        merged["scenes_outline"] = [str(s).strip() for s in scenes_outline if str(s).strip()]

    validated = ProposedMVPlan.model_validate(
        {
            **merged,
            "palette": sanitize_palette(merged.get("palette")),
        }
    )
    ctx.plan_state = validated.model_dump()

    if ready_for_approval is True and not validated.timeline_storyboard and not validated.scenes_outline:
        ctx.ready_for_approval = False
        return json.dumps(
            {
                "ok": False,
                "error": "尚未写入卡在时间轴上的 timeline_storyboard（每幕起止时间码、关键帧时间点与转场），请补充后再设 ready_for_approval=true。",
            },
            ensure_ascii=False,
        )
    if ready_for_approval is not None:
        ctx.ready_for_approval = bool(ready_for_approval)

    tl_n = len(ctx.plan_state.get("timeline_storyboard") or [])
    kf_n = sum(len(s.get("keyframes") or []) for s in (ctx.plan_state.get("timeline_storyboard") or []))
    scenes_n = tl_n or len(ctx.plan_state.get("scenes_outline") or [])
    summary_parts: list[str] = []
    if ctx.plan_state.get("title") and ctx.plan_state["title"] != "Untitled MV":
        summary_parts.append(f"《{ctx.plan_state['title']}》")
    if ctx.plan_state.get("artist"):
        summary_parts.append(str(ctx.plan_state["artist"]))
    if tl_n > 0:
        summary_parts.append(f"{tl_n} 幕时间轴分镜 / {kf_n} 个关键帧")
    elif scenes_n > 0:
        summary_parts.append(f"{scenes_n} 幕分镜")
    elif ctx.plan_state.get("style_name"):
        summary_parts.append(str(ctx.plan_state["style_name"]))

    ctx.tool_traces.append(
        {
            "tool": "update_creative_blueprint",
            "label": "更新原创 MV 蓝图" if tl_n == 0 else "写入时间轴分镜与关键帧",
            "result": " · ".join(summary_parts) or "已同步创作方案",
            "ok": True,
        }
    )
    return json.dumps(
        {
            "ok": True,
            "story_confirmed": bool(ctx.plan_state.get("story_confirmed")),
            "ready_for_approval": ctx.ready_for_approval,
            "timeline_scenes_count": tl_n,
            "keyframes_count": kf_n,
            "warnings": timeline_warnings,
            "note": (
                "时间轴分镜已同步；请在最终答复中清晰呈现时间轴分镜、关键帧卡点与转场安排，并邀请创作者做最后澄清与微调。"
                if tl_n > 0
                else "歌曲故事与方向已同步；请先与创作者澄清确认这首歌的意境与故事脉络，确认后再进入时间轴分镜编排。"
            ),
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
    inspect_uploaded_audio_timeline_tool,
    update_creative_blueprint_tool,
    offer_quick_options_tool,
    read_agent_skill_tool,
    save_creator_memory_tool,
    recall_creator_memory_tool,
]


def build_orchestrator_tools(_ctx: OrchestratorRuntimeContext | None = None) -> list[BaseTool]:
    """Return the canonical LangChain 1.2 @tool list (context is injected via LangGraph ToolRuntime)."""
    return list(ORCHESTRATOR_AGENT_TOOLS)
