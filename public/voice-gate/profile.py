"""Profile documents: where they live, how they load, and how a draft is built.

A profile is a small YAML or JSON file. It carries a name, the rule lists that
replace the generic ones, optional thresholds, and optional preferences such as
"no em dashes". Nothing in it is code, so anyone can write one by hand, and the
bundled skill can build one from a corpus of somebody's writing.
"""

from __future__ import annotations

import errno
import json
import math
import os
import re
import uuid
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

PROFILE_SUFFIXES = (".yaml", ".yml", ".json")
TOP_LEVEL_KEYS = {"name", "description", "applies_to", "rules", "thresholds", "preferences",
                  "exceptions", "context", "measured", "candidates"}
RULE_KEYS = {"verdict_openers", "closing_offers", "cliche_openers", "conclusion_signposts",
             "buzzwords", "banned_words", "marketing_adjectives"}

_WORD = re.compile(r"\b[\w'-]+\b")
_SENTENCE = re.compile(r"(?<=[.!?])\s+")
_EM_DASH = re.compile(r"[\u2014]")

_STOP = set("""the a an and or but if then than that this these those to of in on for with as at by
from is are was were be been being it its i you he she they we not no do does did have has had will
would can could should may might must about into over under again very just so too also more most
such only own same other some any each few both all out up down off our your their my me us them
him her one two get got like want need know think really thing things way""".split())


def plugin_dir() -> Path:
    return Path(__file__).resolve().parent


def served_home() -> Optional[Path]:
    """The home of the profile this turn belongs to, as the host resolves it.

    ``HERMES_HOME`` alone answers for the launch profile, so a process that serves
    several profiles would put plugin data and voice-profile lookups in another
    profile's tree. Core already orders the sources: a context-local override,
    then the variable, then the platform default.
    """
    try:
        import hermes_constants

        home = Path(hermes_constants.get_hermes_home())
    except Exception:
        return None
    return home if str(home) else None


def home_candidates() -> List[Path]:
    """Every place a Hermes home can live on this machine, best first.

    The served profile's home leads, so a lookup never prefers another profile's
    prose. The rest covers a host where core cannot be imported, an older install
    under ``~/.hermes``, and addresses written before the home moved.
    """
    seen: set = set()
    out: List[Path] = []
    local = os.environ.get("LOCALAPPDATA")
    for candidate in (
        served_home(),
        Path(os.environ["HERMES_HOME"]) if os.environ.get("HERMES_HOME") else None,
        Path(local) / "hermes" if local else None,
        Path.home() / ".hermes",
    ):
        if candidate is None or candidate in seen:
            continue
        seen.add(candidate)
        out.append(candidate)
    return out


def hermes_home() -> Path:
    """The home this profile's own plugin data belongs to."""
    served = served_home()
    if served is not None:
        return served
    for candidate in home_candidates():
        if (candidate / "voice-profiles").is_dir():
            return candidate
    return home_candidates()[0]


def search_dirs() -> List[Path]:
    """Where a bare profile name is looked up, most specific first."""
    dirs = [Path(raw) / "voice-profiles" for raw in home_candidates()]
    dirs.append(plugin_dir() / "profiles")
    return dirs


def resolve(target: str) -> Optional[Path]:
    """A profile path for a name or an explicit path, or None."""
    if not target:
        return None
    candidate = Path(os.path.expandvars(os.path.expanduser(str(target))))
    looks_like_path = any(sep in str(target) for sep in ("/", "\\")) or candidate.suffix in PROFILE_SUFFIXES
    if looks_like_path:
        try:
            return candidate.resolve() if candidate.is_file() else None
        except OSError:
            return None
    for directory in search_dirs():
        for suffix in PROFILE_SUFFIXES:
            path = directory / f"{target}{suffix}"
            if path.is_file():
                return path
    return None


def _parse(text: str) -> Dict[str, Any]:
    if text.lstrip().startswith(('{', '[')):
        data = json.loads(text)
        return data if isinstance(data, dict) else {}
    try:
        from ruamel.yaml import YAML
    except ImportError as exc:
        raise ValueError('YAML profiles need the Hermes YAML runtime; use a JSON profile on this host.') from exc
    data = YAML(typ='safe').load(text)
    return data if isinstance(data, dict) else {}


def load(target: str) -> Tuple[Dict[str, Any], Optional[Path], List[str]]:
    """``(profile, path, issues)``. A missing or unreadable profile is not fatal."""
    path = resolve(target)
    if path is None:
        return {}, None, [f"profile {target!r} not found"]
    try:
        data = _parse(path.read_text(encoding="utf-8-sig"))
        issues = validate(data)
    except Exception as exc:
        return {}, path, [f"{path.name}: {exc}"]
    return data, path, issues


def validate(profile: Dict[str, Any]) -> List[str]:
    """Problems a reader can fix. Unknown keys are reported, never fatal."""
    issues: List[str] = []
    if not isinstance(profile, dict):
        return ["profile must be a mapping"]
    for key in profile:
        if key not in TOP_LEVEL_KEYS:
            issues.append(f"unknown key {key!r}")
    name = profile.get("name")
    if not name:
        issues.append("missing name")
    elif not isinstance(name, str) or not name.strip():
        issues.append("name must be a string")
    description = profile.get("description")
    if description is not None and not isinstance(description, str):
        issues.append("description must be a string")
    applies = profile.get("applies_to")
    if applies is not None and not isinstance(applies, (list, tuple)):
        issues.append("applies_to must be a list of profile names")
    elif applies is not None and any(not isinstance(item, str) for item in applies):
        issues.append("applies_to must contain profile name strings")
    rules = profile.get("rules")
    if rules is not None:
        if not isinstance(rules, dict):
            issues.append("rules must be a mapping")
        else:
            for key, value in rules.items():
                if key not in _rules().BASE_RULES:
                    issues.append(f"unknown rule list {key!r}")
                elif not isinstance(value, (list, tuple)):
                    issues.append(f"rule list {key!r} must be a list")
                elif any(not isinstance(item, str) for item in value):
                    issues.append(f"rule list {key!r} must contain strings")
    thresholds = profile.get("thresholds")
    if thresholds is not None:
        _clean, threshold_issues = _rules().validate_thresholds(thresholds)
        issues.extend(threshold_issues)
    preferences = profile.get('preferences')
    if preferences is not None and not isinstance(preferences, dict):
        issues.append('preferences must be a mapping')
    elif preferences:
        for key, value in preferences.items():
            if key not in {'no_em_dash', 'no_semicolon'} or not isinstance(value, bool):
                issues.append(f'unsupported preference or nonboolean value: {key!r}')
    for key in ('measured', 'candidates'):
        value = profile.get(key)
        if value is not None and not isinstance(value, dict):
            issues.append(f"{key} must be a mapping")
    context = profile.get('context')
    if context is not None and context != '':
        if not isinstance(context, str):
            issues.append('context must be a string')
        elif context.strip().lower() not in {*_rules().CONTEXT_RELAXED, 'fiction'}:
            issues.append('unknown context')
    if profile.get("exceptions") is not None:
        raw = profile["exceptions"]
        if not isinstance(raw, (dict, list, tuple, str)):
            issues.append("exceptions must be a mapping, a list of lines, or one line per entry")
        else:
            try:
                table = _rules().exceptions(raw)
                names = _exception_names(raw)
            except Exception:
                issues.append("exceptions has no usable entry")
                table, names = {}, []
            for entry in names:
                if not _rules().canonical_tell(entry):
                    issues.append(f"unknown exception tell {entry!r}")
            if not table:
                issues.append("exceptions has no usable entry")
    return issues


def _rules():
    from . import rules as module

    return module


def _exception_names(raw: Any) -> List[str]:
    if isinstance(raw, dict):
        return [str(key) for key in raw]
    items: List[str] = []
    if isinstance(raw, str):
        items = [line for line in raw.splitlines() if line.strip()]
    elif isinstance(raw, (list, tuple)):
        items = [str(key) if isinstance(item, dict) else str(item)
                 for item in raw for key in (item.keys() if isinstance(item, dict) else [item])]
    return [item.partition(":")[0] for item in items]


def stats(samples: List[str]) -> Dict[str, Any]:
    """Measured habits across a corpus. Numbers only, no judgement."""
    joined = "\n\n".join(samples)
    words = _WORD.findall(joined)
    sentences = [s for s in _SENTENCE.split(joined) if s.strip()]
    lengths = [len(_WORD.findall(s)) for s in sentences] or [0]
    return {
        "samples": len(samples),
        "words": len(words),
        "sentences": len(sentences),
        "avg_sentence_words": round(sum(lengths) / max(len(lengths), 1), 1),
        "em_dashes": len(_EM_DASH.findall(joined)),
        "semicolons": joined.count(";"),
        "bold_lines": sum(1 for line in joined.splitlines() if line.strip().startswith("**")),
        "contractions": len(re.findall(r"\b\w+'(?:s|t|re|ve|ll|d|m)\b", joined, re.I)),
        "exclamation_marks": joined.count("!"),
    }


def _phrase_counts(samples: List[str], take_first: int, words: int) -> Counter:
    counts: Counter = Counter()
    for sample in samples:
        for sentence in _SENTENCE.split(sample):
            clean = re.sub(r"[*_`#>]+", " ", sentence).strip()
            tokens = _WORD.findall(clean)
            if len(tokens) < 3:
                continue
            chunk = tokens[:words] if take_first else tokens[-words:]
            counts[" ".join(chunk).lower()] += 1
    return counts


def _content_words(samples: List[str], limit: int = 40) -> List[str]:
    words = [w.lower() for w in _WORD.findall("\n".join(samples))]
    return [word for word, _ in Counter(w for w in words if w not in _STOP and len(w) > 3).most_common(limit)]


def save_draft_exclusive(directory: Path, name: str, draft: Dict[str, Any]) -> Tuple[Optional[Path], Optional[str]]:
    """Write a new JSON draft without overwriting an existing one.

    The bytes are written to a private temporary file first, then linked into
    place with ``os.link``: the link fails atomically if the destination exists,
    so two concurrent saves cannot both win and a crash cannot leave a partial
    destination behind. Where a filesystem refuses hard links, an exclusive
    ``O_EXCL`` create is used as a fallback.
    """
    directory.mkdir(parents=True, exist_ok=True)
    for suffix in ('.yaml', '.yml', '.json'):
        if (directory / f'{name}{suffix}').exists():
            return None, 'This profile already exists; choose a new name to preserve it.'
    target = directory / f'{name}.json'
    payload = json.dumps(draft, ensure_ascii=False, indent=2)
    temporary = directory / f'.{name}.{os.getpid()}.{uuid.uuid4().hex}.tmp'
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(descriptor, 'w', encoding='utf-8', newline='\n') as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        try:
            os.link(temporary, target)
        except FileExistsError:
            return None, 'This profile already exists; choose a new name to preserve it.'
        except OSError as exc:
            if exc.errno == errno.EEXIST:
                return None, 'This profile already exists; choose a new name to preserve it.'
            try:
                exclusive = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            except FileExistsError:
                return None, 'This profile already exists; choose a new name to preserve it.'
            except OSError as inner:
                return None, f'Could not create the profile draft: {inner}'
            with os.fdopen(exclusive, 'w', encoding='utf-8', newline='\n') as handle:
                handle.write(payload)
                handle.flush()
                os.fsync(handle.fileno())
    except Exception as exc:
        return None, f'Could not write the profile draft: {exc}'
    finally:
        try:
            # The temporary name is derived from a shape-gated profile name;
            # prove it still resolves inside that directory before deleting.
            temporary.resolve().relative_to(target.parent.resolve())
            temporary.unlink()
        except (OSError, ValueError):
            pass
    return target, None


def draft(samples: List[str], name: str = "my-voice") -> Dict[str, Any]:
    """A starting profile from a corpus.

    Openers and closers repeat in real writing, which is what makes them useful
    signatures. Everything here is a candidate: the skill asks the reader to
    keep what is genuinely theirs and delete the rest.
    """
    samples = [s for s in samples if s and s.strip()]
    measured = stats(samples)
    needed = max(2, len(samples) // 10)
    openers = [p for p, count in _phrase_counts(samples, True, 3).most_common(12) if count >= needed]
    closers = [p for p, count in _phrase_counts(samples, False, 6).most_common(12) if count >= needed]
    return {
        "name": name,
        "description": "Draft built from %d sample(s) and %d words. Curate before use."
                       % (measured["samples"], measured["words"]),
        "applies_to": ["default"],
        "thresholds": {"min_words": 200},
        "preferences": {},
        "rules": {},
        "measured": measured,
        "candidates": {
            "openers": openers,
            "closers": closers,
            "frequent_words": _content_words(samples),
        },
    }
