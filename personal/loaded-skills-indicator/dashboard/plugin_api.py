"""Loaded Skills Indicator: backend half.

Mounted at ``/api/plugins/loaded-skills-indicator/`` by the Hermes gateway/web
server. It answers ONE question for the desktop status-bar chip:

    which skills are currently READ INTO this conversation's context,
    which of those were pruned by context compression, and nothing else.

Why a backend at all: the gateway's ``session.history`` RPC deliberately
strips tool-result bodies (except write_file / patch / skill_manage), so a
renderer-only plugin can see *that* ``skill_view`` ran but not whether the
body is still in the transcript or was reduced to a ``[SKILL_PRUNED: ...]``
marker. The durable transcript in ``state.db`` has the bodies, so the exact
answer is computed here and shipped as a compact list.

Derivation (mirrors the agent's own rules):
  * assistant rows carry ``tool_calls`` -> map ``tool_call_id`` to the
    ``skill_view`` argument name;
  * a ``skill_view`` tool row with a body -> that skill is FULL;
  * a tool row whose body is the canonical prune marker -> PRUNED;
  * failed loads (``success: false`` / ``[skill_view] ... FAILED``) are
    ignored: nothing was read;
  * a ``/skill``, bundle or auto-load scaffold turn loads every skill it
    names inline (``agent.skill_commands.skills_loaded_by_scaffold``, with a
    local fallback if that helper moves);
  * prune markers in any row's text (compaction summaries) -> PRUNED.

Only ACTIVE rows are read (``active = 1`` and not ``compacted``), i.e. what
the model actually holds right now. A skill whose body was summarized away
therefore drops out of the count instead of lying about it.

Read-only: the connection is ``mode=ro``, no writes, no credential handling.
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Query

router = APIRouter()

SKILL_TOOL_NAMES = frozenset({"skill_view"})
FULL = "full"
PRUNED = "pruned"

# Canonical marker: "[SKILL_PRUNED: content lost in compression; reload with skill_view(name='x')]"
_PRUNED_RE = re.compile(r"\[SKILL_PRUNED:[^\]]*?skill_view\(name='([^']+)'\)")

# Inline skill payloads the gateway prepends to a user turn: the /skill command,
# a bundle/stacked load, and the channel-bound auto-load on a new session. These
# formats are part of the stored transcript, so the shapes below are parsed
# locally (no import of Hermes internals): a shape change shows up as "no
# inline loads detected", never as a crash.
_INVOKED_PREFIX = '[IMPORTANT: The user has invoked the "'
_INVOKED_NAME_RE = re.compile(r'^\[IMPORTANT: The user has invoked the "([^"]*)" skill')
_SINGLE_MARKER = "The full skill content is loaded below.]"
_BUNDLE_MARKER = " skill bundle,"
_BUNDLE_LOADED_RE = re.compile(r"^Skills loaded: (.+)$", re.MULTILINE)
_AUTO_LOAD_RE = re.compile(
    r'^\[IMPORTANT: The "([^"]*)" skill is auto-loaded\. Follow its instructions for this session\.\]'
)

_CACHE_TTL = 1.5  # seconds; one poll cadence, so a burst of renders is free
_AVAILABLE_TTL = 30.0  # the skills tree changes on install, not per turn
_lock = threading.Lock()
_cache: dict[str, tuple[float, dict]] = {}
_available_cache: dict[str, tuple[float, dict]] = {}


# ---------------------------------------------------------------- paths -----

def _hermes_home() -> Path:
    """This request's profile home (the plugin route runs inside a config scope)."""
    try:
        from hermes_constants import get_hermes_home

        return Path(get_hermes_home())
    except Exception:
        home = os.environ.get("HERMES_HOME")
        return Path(home) if home else Path.home() / ".hermes"


def _state_db(home: Path) -> Path:
    return home / "state.db"


def _candidate_dbs() -> list[Path]:
    """Transcript stores to try, best guess first.

    The router may run in a plugin host whose process home is the launch
    profile (``~/.hermes``) while the request belongs to a named profile whose
    row lives in ``profiles/<name>/state.db``. Rather than trust one home, try
    this request's home, the default root, then every profile — a handful of
    read-only connections, only on a cache miss.
    """
    paths: list[Path] = [_state_db(_hermes_home())]
    try:
        from hermes_constants import get_default_hermes_root

        root = Path(get_default_hermes_root())
        paths.append(_state_db(root))
        paths.extend(sorted((root / "profiles").glob("*/state.db")))
    except Exception:
        pass
    return [p for p in dict.fromkeys(paths) if p.exists()]


def _read_conn(db_path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=2.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


# ------------------------------------------------------------- detection ----

def _scaffold_skills(content: Any) -> list[str]:
    """Skills an inline /skill, bundle or auto-load turn carries."""
    if not isinstance(content, str) or not content.strip():
        return []
    if content.startswith(_INVOKED_PREFIX):
        header = content.split("\n", 1)[0]
        if _BUNDLE_MARKER in header:
            loaded = _BUNDLE_LOADED_RE.search(content)
            if not loaded:
                return []
            return [n.lstrip("/").strip() for n in loaded.group(1).split(",") if n.strip()]
        match = _INVOKED_NAME_RE.match(header)
        if match and header.endswith(_SINGLE_MARKER) and match.group(1):
            return [match.group(1)]
        return []
    match = _AUTO_LOAD_RE.match(content.split("\n", 1)[0])
    return [match.group(1)] if match and match.group(1) else []


def _json(value: Any) -> Any:
    if not isinstance(value, str) or not value:
        return None
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return None


def _tool_call_skills(row: sqlite3.Row) -> list[tuple[str, str]]:
    """(tool_call_id, skill name) for every skill_view call on an assistant row."""
    calls = _json(row["tool_calls"])
    out: list[tuple[str, str]] = []
    for call in calls if isinstance(calls, list) else ():
        if not isinstance(call, dict):
            continue
        fn = call.get("function") if isinstance(call.get("function"), dict) else {}
        if fn.get("name") not in SKILL_TOOL_NAMES:
            continue
        args = _json(fn.get("arguments")) or {}
        name = str(args.get("name") or args.get("skill") or args.get("path") or "").strip()
        if name:
            out.append((str(call.get("id") or call.get("call_id") or ""), name))
    return out


def _tool_row_state(content: Any) -> str:
    """FULL / PRUNED / "" (nothing was read) for one skill_view tool result."""
    if not isinstance(content, str) or not content.strip():
        return ""
    if "[SKILL_PRUNED" in content:
        return PRUNED
    payload = _json(content)
    if isinstance(payload, dict):
        if payload.get("success") is False or payload.get("error"):
            return ""
        return FULL
    head = content.lstrip().split("\n", 1)[0]
    if head.startswith("[skill_view]") and "FAILED" in head:
        return ""
    return FULL


def analyse(rows: list[sqlite3.Row]) -> list[dict]:
    """Ordered, deduped skill states; the LAST event for a name wins."""
    order: list[str] = []
    state: dict[str, dict] = {}
    call_names: dict[str, str] = {}

    def note(name: str, kind: str, ts: Any, origin: str) -> None:
        if name not in state:
            order.append(name)
            state[name] = {"name": name, "state": kind, "last_at": ts, "origin": origin}
        else:
            state[name].update(state=kind, last_at=ts, origin=origin)

    for row in rows:
        role = row["role"]
        content = row["content"]
        ts = row["timestamp"]
        if role == "assistant":
            for call_id, name in _tool_call_skills(row):
                call_names[call_id] = name
            continue
        if role == "tool":
            tool_name = row["tool_name"] or ""
            name = call_names.get(str(row["tool_call_id"] or ""), "")
            if tool_name not in SKILL_TOOL_NAMES and not name:
                continue
            kind = _tool_row_state(content)
            if not kind:
                continue
            if name:
                note(name, kind, ts, "skill_view")
                continue
            for found in _PRUNED_RE.findall(content if isinstance(content, str) else ""):
                note(found, PRUNED, ts, "compaction")
            continue
        if isinstance(content, str) and content:
            for found in _PRUNED_RE.findall(content):
                note(found, PRUNED, ts, "compaction")
            for name in _scaffold_skills(content):
                note(name, FULL, ts, "scaffold")
    return [state[n] for n in order]


def _resolve_session_ids(conn: sqlite3.Connection, session_id: str) -> list[str]:
    """Candidate ``messages.session_id`` values for a runtime or stored id."""
    candidates = [session_id]
    try:
        row = conn.execute(
            "SELECT session_key FROM sessions WHERE session_key = ? OR session_key LIKE ? LIMIT 1",
            (session_id, f"%{session_id}"),
        ).fetchone()
        if row and row["session_key"]:
            key = str(row["session_key"])
            candidates += [key, key.rsplit(":", 1)[-1]]
    except sqlite3.Error:
        pass
    return list(dict.fromkeys(c for c in candidates if c))


def _fetch_rows(conn: sqlite3.Connection, ids: list[str]) -> list[sqlite3.Row]:
    marks = ",".join("?" for _ in ids)
    sql = (
        "SELECT id, role, content, tool_calls, tool_call_id, tool_name, timestamp, display_kind "
        f"FROM messages WHERE session_id IN ({marks}) AND active = 1 "
        "AND (compacted IS NULL OR compacted = 0) ORDER BY id"
    )
    return list(conn.execute(sql, ids))


def _payload(session_id: str, skills: list[dict], degraded: bool) -> dict:
    loaded = [s for s in skills if s["state"] == FULL]
    return {
        "session_id": session_id,
        "count": len(loaded),
        "skills": skills,
        "loaded": [s["name"] for s in loaded],
        "pruned": [s["name"] for s in skills if s["state"] == PRUNED],
        "generated_at": time.time(),
        "degraded": degraded,
        "source": "transcript" if not degraded else "unavailable",
    }


# ---------------------------------------------------------- skills tree ------

_FM_BLOCK_RE = re.compile(r"\A\ufeff?---[ \t]*\r?\n(.*?)\r?\n---", re.S)
_FM_NAME_RE = re.compile(r"^name:[ \t]*(.+?)[ \t]*$", re.MULTILINE)
_FM_DESC_RE = re.compile(r"^description:[ \t]*(.*)$", re.MULTILINE)
_FM_CAT_RE = re.compile(r"^category:[ \t]*(.+?)[ \t]*$", re.MULTILINE)
_MAX_SKILL_FILES = 5000


def _skill_roots() -> list[Path]:
    """Directories that hold SKILL.md files: this profile's, then the default
    root's, the bundled and optional sets, and the skill packs shipped inside
    installed plugins (``plugins/**/SKILL.md``)."""
    homes = [_hermes_home()]
    try:
        from hermes_constants import get_default_hermes_root

        homes.append(Path(get_default_hermes_root()))
    except Exception:
        pass
    candidates: list[Path] = []
    for home in homes:
        home = Path(home)
        candidates += [
            home / "skills",
            home / "hermes-agent" / "skills",
            home / "hermes-agent" / "optional-skills",
            home / "plugins",
        ]
    return [p for p in dict.fromkeys(candidates) if p.is_dir()]


def _unquote(value: str) -> str:
    v = (value or "").strip()
    if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
        return v[1:-1].strip()
    return v


def _describe(path: Path, root: Path) -> dict | None:
    """``{name, description, category, path}`` from one SKILL.md's frontmatter."""
    try:
        with path.open("r", encoding="utf-8", errors="replace") as fh:
            text = fh.read(4096)
    except OSError:
        return None
    block = _FM_BLOCK_RE.match(text)
    if not block:
        return None
    body = block.group(1)
    name_match = _FM_NAME_RE.search(body)
    name = _unquote(name_match.group(1)) if name_match else path.parent.name
    if not name:
        return None
    description = ""
    desc_match = _FM_DESC_RE.search(body)
    if desc_match:
        raw = desc_match.group(1).strip()
        if raw in ("|", ">", "|-", ">-", "|+", ">+"):
            lines = []
            for line in body[desc_match.end():].split("\n"):
                if line.strip() and line[:1] not in (" ", "\t"):
                    break
                lines.append(line.strip())
            description = " ".join(l for l in lines if l)
        else:
            description = _unquote(raw)
    cat_match = _FM_CAT_RE.search(body)
    category = _unquote(cat_match.group(1)) if cat_match else ""
    if not category:
        try:
            rel = path.parent.relative_to(root)
            category = rel.parts[0] if len(rel.parts) > 1 else "general"
        except ValueError:
            category = "general"
    return {"name": name, "description": description, "category": category, "path": str(path)}


def scan_skills() -> list[dict]:
    """Every skill SKILL.md on disk, deduped by name (this profile wins)."""
    found: dict[str, dict] = {}
    for root in _skill_roots():
        try:
            files = sorted(root.glob("**/SKILL.md"))
        except OSError:
            continue
        for path in files[:_MAX_SKILL_FILES]:
            info = _describe(path, root)
            if info and info["name"] not in found:
                found[info["name"]] = info
        if len(found) >= _MAX_SKILL_FILES:
            break
    return sorted(found.values(), key=lambda s: (s["category"], s["name"]))


# ---------------------------------------------------------------- routes ----

@router.get("/health")
def health() -> dict:
    return {"ok": bool(_candidate_dbs()), "home": str(_hermes_home()), "stores": [str(p) for p in _candidate_dbs()]}


@router.get("/skills")
def skills(session_id: str = Query("", description="Runtime or stored session id")) -> dict:
    """Loaded / pruned skills for one session. Empty id -> empty list, never an error."""
    if not session_id.strip():
        return _payload("", [], False)
    cache_key = f"{session_id}"
    now = time.monotonic()
    with _lock:
        hit = _cache.get(cache_key)
        if hit and now - hit[0] < _CACHE_TTL:
            return hit[1]
    for db_path in _candidate_dbs():
        try:
            conn = _read_conn(db_path)
            try:
                ids = _resolve_session_ids(conn, session_id)
                rows = _fetch_rows(conn, ids)
            finally:
                conn.close()
        except sqlite3.Error:
            continue
        if rows:
            result = _payload(session_id, analyse(rows), False)
            with _lock:
                _cache[cache_key] = (now, result)
                if len(_cache) > 32:  # bounded: sessions come and go
                    for key in sorted(_cache, key=lambda k: _cache[k][0])[: len(_cache) - 32]:
                        _cache.pop(key, None)
            return result
    # No store knows this session (a brand-new draft, or a session whose rows
    # have not flushed yet): an honest empty list beats a false error.
    return _payload(session_id, [], False)


@router.get("/available")
def available() -> dict:
    """Every skill on disk (name + description + category), from the same roots
    the agent scans. Best-effort enrichment for the pane's "All skills" view;
    the authoritative list still comes from the gateway's ``skills.manage``."""
    key = str(_hermes_home())
    now = time.monotonic()
    with _lock:
        hit = _available_cache.get(key)
        if hit and now - hit[0] < _AVAILABLE_TTL:
            return hit[1]
    skills = scan_skills()
    result = {"skills": skills, "count": len(skills), "generated_at": time.time(), "source": "skills-tree"}
    with _lock:
        _available_cache[key] = (now, result)
    return result


# --------------------------------------------------- skill document preview --

# Read-only preview of a skill's own Markdown tree (SKILL.md + references/…).
_CATALOG_TTL = 30.0
_MAX_PREVIEW_FILES = 300
_MAX_PREVIEW_BYTES = 512 * 1024
_EXCLUDED_DIRS = frozenset({
    ".git", ".hg", ".svn", "node_modules", "__pycache__", ".venv", "venv", "dist", "build"
})
_catalog_cache: dict[str, tuple[float, dict]] = {}


def _plugin_skill_roots() -> list[tuple[str, Path]]:
    """``(plugin_id, skills_dir)`` for installed plugins that ship skills.

    Plugin skills can be referenced as ``plugin-id:skill-name`` in a transcript
    (``skill_view`` calls), so preview resolution needs their directories too.
    """
    homes = [_hermes_home()]
    try:
        from hermes_constants import get_default_hermes_root
        homes.append(Path(get_default_hermes_root()))
    except Exception:
        pass
    out: list[tuple[str, Path]] = []
    for home in dict.fromkeys(homes):
        try:
            entries = sorted((home / "plugins").iterdir())
        except OSError:
            continue
        for entry in entries:
            if entry.name.startswith(".") or not entry.is_dir():
                continue
            skills_dir = entry / "skills"
            if skills_dir.is_dir():
                out.append((entry.name, skills_dir))
    return out


def _under_skill_root(path: Path, root: Path) -> bool:
    """True when no ancestor ABOVE *path.parent* (up to *root*) is itself a skill."""
    cur = path.parent.parent
    while cur != root and cur != cur.parent:
        if (cur / "SKILL.md").is_file():
            return False
        cur = cur.parent
    return True


def _skill_entries() -> list[dict]:
    """Ordered ``{name, aliases, dir, category, description}`` entries, this
    profile's skills first, then bundled roots, then plugin-provided skills.
    First alias match wins — the same precedence the agent uses for lookups."""
    entries: list[dict] = []
    seen: set[str] = set()

    def add(skill_md: Path, root: Path, plugin_id: str = "") -> None:
        info = _describe(skill_md, root)
        if not info:
            return
        directory = skill_md.parent
        try:
            rel = directory.relative_to(root).as_posix()
        except ValueError:
            rel = directory.name
        aliases = {info["name"], directory.name, rel, rel + "/SKILL.md"}
        if plugin_id:
            for alias in (info["name"], directory.name, rel):
                aliases.add(f"{plugin_id}:{alias}")
        new_aliases = {a for a in aliases if a and a not in seen}
        if not new_aliases:
            return
        seen.update(new_aliases)
        entries.append({
            "name": info["name"],
            "display_name": f"{plugin_id}:{info['name']}" if plugin_id else info["name"],
            "aliases": sorted(new_aliases),
            "dir": directory,
            "category": info["category"],
            "description": info["description"],
        })

    for root in _skill_roots():
        try:
            files = sorted(root.glob("**/SKILL.md"))
        except OSError:
            continue
        for skill_md in files[:_MAX_SKILL_FILES]:
            if _under_skill_root(skill_md, root):
                add(skill_md, root)
    for plugin_id, root in _plugin_skill_roots():
        try:
            files = sorted(root.glob("**/SKILL.md"))
        except OSError:
            continue
        for skill_md in files[:_MAX_SKILL_FILES]:
            if _under_skill_root(skill_md, root):
                add(skill_md, root, plugin_id)
    return entries


def _skill_catalog() -> dict[str, dict]:
    """Profile-scoped alias -> skill entry index, cached briefly."""
    key = str(_hermes_home())
    now = time.monotonic()
    with _lock:
        hit = _catalog_cache.get(key)
        if hit and now - hit[0] < _CATALOG_TTL:
            return hit[1]
    index: dict[str, dict] = {}
    for entry in _skill_entries():
        for alias in entry["aliases"]:
            index.setdefault(alias, entry)
    with _lock:
        _catalog_cache[key] = (now, index)
        if len(_catalog_cache) > 16:
            for old in sorted(_catalog_cache, key=lambda k: _catalog_cache[k][0])[: len(_catalog_cache) - 16]:
                _catalog_cache.pop(old, None)
    return index


def _resolve_skill(name: str) -> dict | None:
    clean = (name or "").strip().replace("\\", "/").lstrip("/")
    if not clean:
        return None
    catalog = _skill_catalog()
    return catalog.get(clean) or catalog.get(clean.rsplit("/", 1)[-1])


def _skill_files(directory: Path) -> list[dict]:
    """Markdown files inside ONE skill's core folder and subfolders.

    SKILL.md always comes first, then root-level docs, then folder groups in
    path order. Nested SKILL.md files belong to their own skill and are skipped.
    """
    try:
        root_resolved = directory.resolve()
        candidates = sorted(directory.rglob("*"))
    except OSError:
        return []
    files: list[dict] = []
    for path in candidates:
        if len(files) >= _MAX_PREVIEW_FILES:
            break
        try:
            rel = path.relative_to(directory).as_posix()
        except ValueError:
            continue
        if any(part.startswith(".") or part in _EXCLUDED_DIRS for part in rel.split("/")):
            continue
        if path.is_symlink() or not path.is_file():
            continue
        if path.suffix.lower() != ".md":
            continue
        if path.name.upper() == "SKILL.MD" and path.parent != directory:
            continue  # nested skill; its own core folder owns that file
        try:
            if not path.resolve().is_relative_to(root_resolved):
                continue
            size = path.stat().st_size
        except (OSError, ValueError):
            continue
        section = "Main" if rel.upper() == "SKILL.MD" else (rel.split("/", 1)[0] + "/" if "/" in rel else "Skill folder")
        files.append({"path": rel, "label": rel, "section": section, "bytes": size})
    files.sort(key=lambda f: (
        0 if f["path"].upper() == "SKILL.MD" else 1,
        0 if "/" not in f["path"] else 1,
        f["path"].lower()
    ))
    return files


@router.get("/files")
def files(name: str = Query("", description="Skill name, plugin:skill, or skill path")) -> dict:
    """List SKILL.md plus every Markdown file in the skill folder/subfolders."""
    entry = _resolve_skill(name)
    if not entry:
        return {"ok": False, "error": "Skill not found", "name": name, "files": []}
    return {
        "ok": True,
        "name": name,
        "skill": entry["display_name"],
        "main": "SKILL.md",
        "files": _skill_files(entry["dir"]),
        "generated_at": time.time()
    }


@router.get("/file")
def file(name: str = Query(""), path: str = Query("")) -> dict:
    """Full UTF-8 text of one whitelisted Markdown file inside a skill."""
    rel = (path or "").strip().replace("\\", "/")
    if not rel or rel.startswith("/") or ".." in rel.split("/") or not rel.lower().endswith(".md"):
        return {"ok": False, "error": "Invalid skill file path", "name": name, "path": path}
    entry = _resolve_skill(name)
    if not entry:
        return {"ok": False, "error": "Skill not found", "name": name, "path": rel}
    allowed = {f["path"] for f in _skill_files(entry["dir"])}
    if rel not in allowed:
        return {"ok": False, "error": "File not in this skill", "name": name, "path": rel}
    target = entry["dir"] / rel
    try:
        if not target.resolve().is_relative_to(entry["dir"].resolve()):
            return {"ok": False, "error": "File escapes the skill folder", "name": name, "path": rel}
        with target.open("rb") as fh:
            raw = fh.read(_MAX_PREVIEW_BYTES + 1)
    except OSError:
        return {"ok": False, "error": "Could not read file", "name": name, "path": rel}
    truncated = len(raw) > _MAX_PREVIEW_BYTES
    if truncated:
        raw = raw[:_MAX_PREVIEW_BYTES]
    text = raw.decode("utf-8", errors="replace").lstrip("\ufeff")
    return {
        "ok": True,
        "name": name,
        "skill": entry["display_name"],
        "path": rel,
        "label": rel,
        "content": text,
        "bytes": len(raw),
        "truncated": truncated,
        "generated_at": time.time()
    }
