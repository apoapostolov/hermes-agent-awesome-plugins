"""Outbound reply guard for the ``::nextsteps`` directive.

Two deterministic jobs run through ``transform_llm_output`` before a reply is
delivered or persisted:

1. **Repair**: a model sometimes closes the brace before every attribute is written
   (``::nextsteps{q1="..."} title="..."}``). The parser reads only what is inside
   the brace pair, so the stranded pairs leak as raw text under the chips. Fold them
   back inside, on every surface, before the reply's stamps run.
2. **Text render**: only the desktop app draws chips. On Telegram, WhatsApp,
   Discord, cron, TUI and CLI a directive would arrive as source text. Replace it
   with a plain numbered list after every stamp, so nothing display-only reaches
   a reader who cannot use a chip.

Both jobs claim this plugin's directive alone. Any reply without a well-formed
``::nextsteps{...}`` body comes back unchanged; a body with no ``qN`` is never
blanked out. The hook owns the fail-safe: an internal error delivers the original
reply.
"""

from __future__ import annotations

import re

try:  # normal plugin load; the test suite imports these modules top-level
    from .offers import DRAWS
except ImportError:  # pragma: no cover - flat import path used by tests
    from offers import DRAWS  # type: ignore[no-redef]

# A brace-free body, the same bound the parser and the body cap use.
_DIRECTIVE_RE = re.compile(r"::nextsteps\{([^{}]*)\}")

# Stray closing braces and key="value" pairs glued after a directive, in any
# order: the model can close early, add attributes, then close again.
_BRACE_RUN = r"(?:\s*}+)+"
_ATTR_PAIR = r'\s+[a-zA-Z][A-Za-z0-9_-]*="[^"]*"'
_TRAILING_ATTRS_RE = re.compile(
    rf"((?:{_BRACE_RUN})?(?:{_ATTR_PAIR})+(?:{_BRACE_RUN})?|{_BRACE_RUN})"
)

_ATTR_RE = re.compile(r'([a-zA-Z][A-Za-z0-9_-]*)="([^"]*)"')
_QNUM_RE = re.compile(r"q(\d+)\Z")

# Attributes that only shape the card. They were never part of the sent text.
_DISPLAY_ONLY = frozenset(
    {
        "title", "tags", "rec", "risky", "alt", "multi", "answer",
        "carry", "steer", "accent", "sid", "proceed", "other", "otherlabel",
        "kind", "free",
    }
)


def _fold_trailing(text: str) -> tuple[str, int]:
    """Fold key="value" pairs stranded after a closing brace back into the body."""
    repairs = 0
    parts: list[str] = []
    pos = 0
    for match in _DIRECTIVE_RE.finditer(text):
        trail = _TRAILING_ATTRS_RE.match(text, match.end())
        if not trail:
            continue
        # Rebuild the pairs instead of stripping braces by hand: a brace can
        # appear before, between or after attributes, and never inside a value.
        attrs = " ".join(
            f'{key}="{value}"' for key, value in _ATTR_RE.findall(trail.group(1))
        )
        body = (match.group(1) + " " + attrs).strip()
        parts.append(text[pos:match.start()])
        parts.append("::nextsteps{" + body + "}")
        pos = trail.end()
        repairs += 1
    if not repairs:
        return text, 0
    parts.append(text[pos:])
    return "".join(parts), repairs


def _parse_attrs(body: str) -> dict[str, str]:
    # The app lowercases attribute keys; do the same here so `otherLabel` and
    # `otherlabel` are one attribute.
    return {key.lower(): value for key, value in _ATTR_RE.findall(body)}


def _render_text(body: str) -> str:
    """Plain-text form of one directive, or "" when it offers no options."""
    attrs = _parse_attrs(body)
    questions: list[tuple[int, str]] = []
    for key, value in attrs.items():
        if key in _DISPLAY_ONLY:
            continue
        matched = _QNUM_RE.match(key)
        if matched:
            questions.append((int(matched.group(1)), value))
    if not questions:
        return ""
    questions.sort()
    lines = [attrs.get("title", "")] if attrs.get("title") else []
    lines.extend("%d. %s" % (number, value) for number, value in questions)
    return "\n".join(line for line in lines if line)


def repair_directives(text: str) -> str:
    """Put stranded attributes back inside the brace pair, on every platform."""
    if not isinstance(text, str) or "::nextsteps{" not in text:
        return text
    repaired, _ = _fold_trailing(text)
    return repaired


def render_for_channel(text: str, platform: str = "", mobile: bool = False) -> str:
    """Render directives as numbered lists where no chip renderer can be read.

    ``mobile`` is a per-turn fact from the submitting client. A phone that taps a
    turn in a desktop-origin session still reads the reply on a screen without
    chips, so the text form wins even though the session platform says desktop.
    """
    if not isinstance(text, str) or "::nextsteps{" not in text:
        return text
    if str(platform or "").strip().lower() in DRAWS and not mobile:
        return text
    return _DIRECTIVE_RE.sub(lambda match: _render_text(match.group(1)) or match.group(0), text)
