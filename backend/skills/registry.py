from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml
from langchain_core.tools import tool

from config.settings import ROOT_DIR


BUILTIN_SKILLS_ROOT = ROOT_DIR / "backend" / "skills" / "builtin"
AGENT_SKILLS_ROOT = ROOT_DIR / ".skill"
SKILL_EXTENSIONS = (".skill", ".md", ".markdown")


@dataclass(frozen=True)
class SkillEntry:
    name: str
    version: str
    category: str
    badge: str
    description: str
    body: str
    content_hash: str
    source: str  # "agent_skill" (project .skill/) | "builtin" (MV production builtin)
    enabled: bool
    hidden: bool
    path: Path


def _safe_skill_slug(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_\-]", "-", name.strip().lower()).strip("_-")
    if not slug or len(slug) > 80:
        raise ValueError("Skill 名称只能包含字母、数字、下划线或连字符，长度 1-80")
    return slug


def _render_skill_file(
    *,
    name: str,
    version: str,
    category: str,
    badge: str,
    description: str,
    body: str,
    enabled: bool = True,
) -> str:
    frontmatter = yaml.safe_dump(
        {
            "name": name,
            "version": version,
            "category": category,
            "badge": badge,
            "description": description,
            "enabled": enabled,
        },
        allow_unicode=True,
        sort_keys=False,
    ).strip()
    return f"---\n{frontmatter}\n---\n\n{body.strip()}\n"


class MVSkillRegistry:
    """Dual-root skill catalog:
    - Project-root `.skill/` holds Agent-driving workflow skills (grill-me, superpowers, user custom/imported).
    - `backend/skills/builtin/` holds built-in MV production skills (storyboard, kinetic typography, Remotion, QA).
    """

    def __init__(self, builtin_root: Path = BUILTIN_SKILLS_ROOT, agent_root: Path = AGENT_SKILLS_ROOT):
        self._builtin_root = builtin_root
        self._agent_root = agent_root
        self._skills: dict[str, SkillEntry] = {}
        self.reload()

    def reload(self) -> None:
        self._skills.clear()
        self._load_dir(self._builtin_root, source="builtin")
        self._agent_root.mkdir(parents=True, exist_ok=True)
        # Project .skill/ loads second so user/agent skills take priority
        self._load_dir(self._agent_root, source="agent_skill")

    def _load_dir(self, directory: Path, *, source: str) -> None:
        if not directory.is_dir():
            return
        files = sorted(
            p for p in directory.iterdir() if p.is_file() and p.suffix.lower() in SKILL_EXTENSIONS
        )
        for file_path in files:
            raw = file_path.read_text(encoding="utf-8")
            meta, body = _parse_frontmatter(raw)
            name = str(meta.get("name") or file_path.stem).strip()
            entry = SkillEntry(
                name=name,
                version=str(meta.get("version") or "1.0.0"),
                category=str(meta.get("category") or ("dialogue" if source == "agent_skill" else "direction")),
                badge=str(meta.get("badge") or "").strip(),
                description=str(meta.get("description") or "").strip(),
                body=body.strip(),
                content_hash=hashlib.sha256(body.encode("utf-8")).hexdigest()[:12],
                source=source,
                enabled=bool(meta.get("enabled", True)),
                hidden=bool(meta.get("hidden", False)),
                path=file_path,
            )
            self._skills[name] = entry

    def catalog_prompt(self, categories: set[str] | None = None) -> str:
        self.reload()
        lines = ["可用专业技能目录（按需调用 load_skill 工具读取完整规范）："]
        for entry in self._skills.values():
            if not entry.enabled:
                continue
            if categories and entry.category not in categories and entry.source != "agent_skill":
                continue
            tag = "Agent驱动(.skill)" if entry.source == "agent_skill" else f"内置制作({entry.category})"
            lines.append(f"- `/{entry.name}` (v{entry.version} · {tag}): {entry.description}")
        return "\n".join(lines)

    def list_public(self, *, include_body: bool = False, include_hidden: bool = False) -> list[dict[str, Any]]:
        self.reload()
        order_rank = {"cinematic-long-take": 0, "kinetic-typography": 1, "hybrid-ai-visual": 2, "audio-reactive-remotion": 3, "visual-qa-critic": 4}
        entries = sorted(
            (s for s in self._skills.values() if include_hidden or not s.hidden),
            key=lambda s: (
                0 if s.source == "agent_skill" else 1,
                order_rank.get(s.name, 10),
                s.name,
            ),
        )
        items: list[dict[str, Any]] = []
        for s in entries:
            row: dict[str, Any] = {
                "name": s.name,
                "version": s.version,
                "category": s.category,
                "badge": s.badge,
                "description": s.description,
                "content_hash": s.content_hash,
                "source": s.source,
                "enabled": s.enabled,
                "hidden": s.hidden,
                "filename": s.path.name,
                "location": ".skill/" if s.source == "agent_skill" else "内置",
            }
            if include_body:
                row["body"] = s.body
            items.append(row)
        return items

    def get(self, name: str) -> SkillEntry | None:
        self.reload()
        return self._skills.get(name.strip().lstrip("/"))

    def is_hidden(self, name: str) -> bool:
        clean = name.strip().lstrip("/")
        entry = self._skills.get(clean)
        if entry is not None:
            return bool(entry.hidden)
        return clean in {"grill-me", "superpowers"}

    def save_custom_skill(
        self,
        *,
        name: str,
        description: str,
        body: str,
        category: str = "dialogue",
        badge: str = "New",
        version: str = "1.0.0",
        enabled: bool = True,
    ) -> dict[str, Any]:
        slug = _safe_skill_slug(name)
        self._agent_root.mkdir(parents=True, exist_ok=True)
        # Unify all Agent Skills as standard Markdown (.md) documents
        legacy_skill = self._agent_root / f"{slug}.skill"
        if legacy_skill.is_file():
            legacy_skill.unlink()
        target = self._agent_root / f"{slug}.md"
        content = _render_skill_file(
            name=slug,
            version=version.strip() or "1.0.0",
            category=category.strip() or "dialogue",
            badge=badge.strip(),
            description=description.strip() or f"Agent skill: {slug}",
            body=body,
            enabled=enabled,
        )
        target.write_text(content, encoding="utf-8")
        self.reload()
        entry = self._skills[slug]
        return {
            "name": entry.name,
            "version": entry.version,
            "category": entry.category,
            "badge": entry.badge,
            "description": entry.description,
            "body": entry.body,
            "content_hash": entry.content_hash,
            "source": entry.source,
            "enabled": entry.enabled,
            "filename": entry.path.name,
            "location": ".skill/",
        }

    def import_skill_file(self, filename: str, raw_text: str) -> dict[str, Any]:
        meta, body = _parse_frontmatter(raw_text)
        raw_name = str(meta.get("name") or Path(filename).stem)
        slug = _safe_skill_slug(raw_name)
        description = str(meta.get("description") or "").strip()
        if not description:
            first_line = next((line.lstrip("# ").strip() for line in body.splitlines() if line.strip()), slug)
            description = first_line[:160]
        return self.save_custom_skill(
            name=slug,
            version=str(meta.get("version") or "1.0.0"),
            category=str(meta.get("category") or "dialogue"),
            badge=str(meta.get("badge") or "New"),
            description=description,
            body=body.strip() or raw_text.strip(),
            enabled=bool(meta.get("enabled", True)),
        )

    def delete_custom_skill(self, name: str) -> bool:
        slug = _safe_skill_slug(name)
        deleted = False
        for ext in SKILL_EXTENSIONS:
            target = self._agent_root / f"{slug}{ext}"
            if target.is_file():
                target.unlink()
                deleted = True
        if deleted:
            self.reload()
        return deleted

    def load_skills_for_agent(
        self,
        *,
        agent_role: str,
        categories: set[str],
        explicit_names: list[str] | None = None,
        user_invoked_skills: list[str] | None = None,
    ) -> tuple[str, list[dict[str, str]]]:
        self.reload()
        audit: list[dict[str, str]] = []
        load_tool = self.make_load_skill_tool(audit)
        blocks: list[str] = [self.catalog_prompt(categories)]
        selected_names: list[tuple[str, str]] = []
        seen: set[str] = set()

        for raw_name in user_invoked_skills or []:
            clean = raw_name.strip().lstrip("/")
            entry = self._skills.get(clean)
            if entry and entry.enabled and clean not in seen:
                seen.add(clean)
                selected_names.append((clean, "user_slash_command"))

        for name in explicit_names or []:
            entry = self._skills.get(name)
            if entry and entry.enabled and name not in seen:
                seen.add(name)
                selected_names.append((name, f"{agent_role}_auto_selected"))

        for entry in self._skills.values():
            if not entry.enabled or entry.name in seen:
                continue
            if entry.source == "agent_skill" and (entry.category in categories or entry.category == "custom"):
                seen.add(entry.name)
                selected_names.append((entry.name, f"{agent_role}_agent_skill"))

        for name, reason in selected_names:
            blocks.append(load_tool.invoke({"name": name, "reason": reason}))

        enriched_audit = [{**row, "agent": agent_role} for row in audit]
        return "\n\n".join(blocks), enriched_audit

    def make_load_skill_tool(self, audit_log: list[dict[str, str]] | None = None):
        registry = self

        @tool("load_skill")
        def load_skill(name: str, reason: str) -> str:
            """按需加载指定名称的 .skill 完整指南。"""
            entry = registry.get(name)
            if entry is None or not entry.enabled:
                available = ", ".join(k for k, v in registry._skills.items() if v.enabled)
                return f"未找到已启用的 Skill '{name}'。可用列表：{available}"
            if audit_log is not None:
                audit_log.append(
                    {
                        "skill": entry.name,
                        "version": entry.version,
                        "hash": entry.content_hash,
                        "reason": reason,
                    }
                )
            return f"# Skill: /{entry.name} (v{entry.version})\n\n{entry.body}"

        return load_skill


def _parse_frontmatter(raw: str) -> tuple[dict[str, Any], str]:
    if raw.startswith("---"):
        parts = raw.split("---", 2)
        if len(parts) == 3:
            meta = yaml.safe_load(parts[1]) or {}
            return (meta if isinstance(meta, dict) else {}), parts[2]
    return {}, raw


skill_registry = MVSkillRegistry()
