"""The grilling interview: a structured channel for adversarial questioning.

A model that writes `::grill{q1="..." k1="c" o1="A|B"}` by hand has to escape
quotes, keep the brace under core's 2,048-character body cap and remember which
questions are choices. The `next_steps_grill` tool passes a JSON array instead:
the arguments are validated here, one directive is appended by the existing
`transform_llm_output` hook, and the model's prose stays prose.

The directive is a flat list of attributes, because core's transcript parser
reads `key="value"` pairs with no escaping:

    ::grill{q1="What is the real goal?" k1="c" o1="Keep|Rewrite" y1="1"
            q2="What breaks if it fails?" k2="o" r2="1" sid="a1b2c3d4e5f6"}

`qN` is the question, `kN` is `c` (choice) or `o` (open), `oN` holds the pipe
separated choices of a choice question, `yN` the 1-based recommended choices
(or `1` on an open question to mark the question itself as recommended), `rN`
the 1-based risky choices (or `1` on an open question for a RISKY pill), and
`sid` is the chat fingerprint stamped by the hook. Every value is sanitised:
core ends an attribute at the first quote and rejects braces in the body.
"""

from __future__ import annotations

import re
import threading
import time

try:  # the plugin loads this as a package; the test suite imports it top-level
    from .offers import DRAWS, session_fingerprint
except ImportError:
    from offers import DRAWS, session_fingerprint

MAX_QUESTIONS = 10
MAX_CHOICES = 8
MAX_QUESTION_CHARS = 100
MAX_CHOICE_CHARS = 40
# Core's DIRECTIVE_BODY_MAX is 2048; leave room for the trailing sid attribute.
MAX_BODY_CHARS = 2_000
PENDING_TTL_SECONDS = 900.0

GRILL_DIRECTIVE_RE = re.compile(r"::grill\s*\{")
_BODY_RE = re.compile(r"(::grill\s*\{)([^}]*)(\})")
_WHITESPACE = re.compile(r"\s+")


def _sane(value: object, limit: int, separator: bool = False) -> str:
    """One attribute value: single-spaced, no quote, brace, newline or pipe."""
    text = _WHITESPACE.sub(" ", str(value if value is not None else "")).strip()
    text = text.replace('"', "'").replace("{", "(").replace("}", ")")
    if separator:
        text = text.replace("|", "/")
    return text[:limit]


def _numbers(value: object, count: int) -> list[int]:
    """1-based positions from a bool, an int or a list, clamped to the choices."""
    if isinstance(value, bool):
        return [1] if value and count >= 1 else []
    if isinstance(value, (int, float)):
        try:
            number = int(value)
        except (TypeError, ValueError):
            return []
        return [number] if 1 <= number <= count else []
    if isinstance(value, str):
        value = re.split(r"[,;\s]+", value.strip())
    if not isinstance(value, (list, tuple, set)):
        return []
    out: list[int] = []
    for item in value:
        try:
            number = int(item)
        except (TypeError, ValueError):
            continue
        if 1 <= number <= count and number not in out:
            out.append(number)
    return sorted(out)


def clean(questions: object) -> list[dict]:
    """Validated questions, or ValueError naming what is wrong.

    Each question is ``{text, kind, choices, recommended, risky}``. A question
    with choices is a choice question; one without is open. Recommended and
    risky are 1-based choice positions for a choice question, and a simple
    flag for an open question.
    """
    if isinstance(questions, str):
        questions = [questions]
    if not isinstance(questions, (list, tuple)):
        raise ValueError("questions must be an array of up to 10 questions")
    out: list[dict] = []
    for raw in questions:
        if isinstance(raw, str):
            raw = {"text": raw}
        if not isinstance(raw, dict):
            continue
        text = _sane(raw.get("text") or raw.get("question") or raw.get("q"), MAX_QUESTION_CHARS)
        if not text:
            continue
        choices = raw.get("choices") or raw.get("options") or []
        if isinstance(choices, str):
            choices = [part for part in choices.split("|") if part.strip()]
        if not isinstance(choices, (list, tuple)):
            choices = []
        choices = [_sane(choice, MAX_CHOICE_CHARS, separator=True) for choice in choices]
        choices = [choice for choice in choices if choice][:MAX_CHOICES]
        kind = str(raw.get("kind") or raw.get("type") or "").strip().lower()
        if kind not in ("c", "choice", "o", "open"):
            kind = "c" if choices else "o"
        is_choice = kind in ("c", "choice")
        if is_choice and len(choices) < 2:
            kind, is_choice = "o", False
            choices = []
        if not is_choice:
            choices = []
        count = len(choices) if is_choice else 1
        out.append(
            {
                "text": text,
                "kind": "c" if is_choice else "o",
                "choices": choices,
                "recommended": _numbers(raw.get("recommended") or raw.get("rec"), count),
                "risky": _numbers(raw.get("risky") or raw.get("risk"), count),
            }
        )
    if not out:
        raise ValueError("an interview needs at least one non-empty question")
    return out[:MAX_QUESTIONS]


def _attribute(question: dict, index: int) -> str:
    n = index + 1
    parts = ['q{}="{}"'.format(n, question["text"]), 'k{}="{}"'.format(n, question["kind"])]
    if question["choices"]:
        parts.append('o{}="{}"'.format(n, "|".join(question["choices"])))
    if question["recommended"]:
        parts.append('y{}="{}"'.format(n, ",".join(str(v) for v in question["recommended"])))
    if question["risky"]:
        parts.append('r{}="{}"'.format(n, ",".join(str(v) for v in question["risky"])))
    return " ".join(parts)


def directive(questions: list[dict], sid: str = "") -> str:
    """The paragraph the renderer reads, trimmed to core's brace-body cap.

    Questions are dropped from the end, never truncated in the middle, so a
    long interview still shows whole questions rather than broken ones.
    """
    kept = list(questions)
    while kept:
        body = " ".join(_attribute(q, i) for i, q in enumerate(kept))
        if sid:
            body += ' sid="' + sid + '"'
        if len(body) <= MAX_BODY_CHARS:
            return "::grill{" + body + "}"
        kept.pop()
    return "::grill{sid=\"" + sid + "\"}"


def stamp_session(text: str, session: str = "") -> str:
    """Name the chat in a written grill directive, idempotently."""
    fingerprint = session_fingerprint(session)
    if not fingerprint or not isinstance(text, str) or not GRILL_DIRECTIVE_RE.search(text):
        return text

    def one(match):
        if re.search(r"\bsid\s*=", match.group(2)):
            return match.group(0)
        return match.group(1) + 'sid="' + fingerprint + '" ' + match.group(2) + match.group(3)

    try:
        return _BODY_RE.sub(one, text)
    except Exception:
        return text


def strip_directive(text: str) -> str:
    """Remove a written ::grill directive when the multi-step gate is off.

    The renderer cannot read plugin settings, so a directive left in a reply would
    still draw the rail after the tool, command and skill have been withdrawn.
    Prose around it stays; only the directive and the blank lines it leaves go.
    """
    if not isinstance(text, str) or "::grill" not in text:
        return text
    try:
        out = _BODY_RE.sub("", text)
        out = re.sub(r"[ \t]+\n", "\n", out)
        out = re.sub(r"\n{3,}", "\n\n", out)
        out = re.sub(r"[ \t]{2,}", " ", out)
        return out.strip()
    except Exception:  # a hook must never break a reply
        return text


class PendingGrill:
    """One interview registration per session, consumed by the reply it belongs to."""

    def __init__(self, ttl: float = PENDING_TTL_SECONDS, clock=time.monotonic) -> None:
        self._ttl = ttl
        self._clock = clock
        self._lock = threading.Lock()
        self._entries: dict[str, tuple[float, list[dict]]] = {}

    def put(self, session_id: str, questions: list[dict]) -> None:
        with self._lock:
            self._entries[str(session_id or "")] = (self._clock(), list(questions))

    def take(self, session_id: str) -> list[dict] | None:
        key = str(session_id or "")
        with self._lock:
            entry = self._entries.pop(key, None)
        if entry is None:
            return None
        created, questions = entry
        if self._clock() - created > self._ttl:
            return None
        return questions

    def forget(self, session_id: str) -> None:
        with self._lock:
            self._entries.pop(str(session_id or ""), None)


PENDING = PendingGrill()


def attach(
    text: str, session_id: str, platform: str = "", pending: PendingGrill | None = None
) -> str | None:
    """Append a registered interview to the reply, or leave the reply alone.

    Off the Desktop the directive would arrive as text, so the registration is
    dropped. A reply that already wrote a grill directive of its own wins.
    """
    store = pending if pending is not None else PENDING
    if not isinstance(text, str) or not text:
        store.forget(session_id)
        return None
    if str(platform or "").strip().lower() not in DRAWS:
        store.forget(session_id)
        return None
    if GRILL_DIRECTIVE_RE.search(text):
        store.forget(session_id)
        return None
    questions = store.take(session_id)
    if questions is None:
        return None
    return text.rstrip() + "\n\n" + directive(questions, session_fingerprint(session_id))


def final_post(questions: list[dict], answers: dict) -> str:
    """One message with every question and its answer or skipped marker.

    Shared by the renderer contract: 1-based numbering, one line per question,
    ``skipped`` for a question the user passed on. An unresolved question is
    skipped as well, so the final post never leaves a blank line.
    """
    lines = []
    for index, question in enumerate(questions):
        state = answers.get(index) if isinstance(answers, dict) else None
        if isinstance(state, dict):
            skipped = state.get("skipped") is True
            value = str(state.get("value") or "").strip()
        else:
            skipped, value = True, ""
        answer = "skipped" if skipped or not value else value
        lines.append("{}. {}: {}".format(index + 1, question["text"], answer))
    return "\n".join(lines)


NEXT_STEPS_GRILL_SCHEMA = {
    "name": "next_steps_grill",
    "description": (
        "Run an adversarial interview under the reply you are about to write. Use it "
        "when a request is a vague idea or a plan with unresolved decisions, not for "
        "simple tasks. Pass up to 10 questions; each with choices is a choice question, "
        "each without is an open question. Give each question your recommended answer "
        "and mark the ones whose answer could damage files, a build or money as risky. "
        "The interview renders as a ten-segment rail with Back, Next and Skip; one "
        "final message carries every question with its answer or skipped marker. "
        "Do not also write a ::grill directive."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "questions": {
                "type": "array",
                "minItems": 1,
                "maxItems": MAX_QUESTIONS,
                "items": {
                    "type": "object",
                    "properties": {
                        "text": {
                            "type": "string",
                            "description": "The question, under 100 characters, in the words the user used.",
                        },
                        "choices": {
                            "type": "array",
                            "items": {"type": "string"},
                            "maxItems": MAX_CHOICES,
                            "description": (
                                "Two to eight short answers for a choice question. Leave it out for an "
                                "open question that needs typed text."
                            ),
                        },
                        "recommended": {
                            "description": (
                                "For a choice question, the 1-based numbers of the choices you recommend, "
                                "or true for an open question you recommend answering. Only recommend "
                                "what you would choose yourself."
                            ),
                        },
                        "risky": {
                            "description": (
                                "For a choice question, the 1-based numbers of choices that could damage "
                                "something; for an open question, true when the decision itself is risky. "
                                "A guess about damage is worse than no warning, so leave it out when unsure."
                            ),
                        },
                    },
                    "required": ["text"],
                },
            },
        },
        "required": ["questions"],
    },
}


def handler(store: PendingGrill | None = None):
    """Validate, register, and tell the model what was drawn."""
    target = store if store is not None else PENDING

    def next_steps_grill(params: dict, session_id: str = "", **kwargs) -> str:
        del kwargs
        params = params if isinstance(params, dict) else {}
        try:
            questions = clean(params.get("questions"))
        except ValueError as exc:
            return "Interview not registered: %s. Nothing was drawn for this reply." % exc
        target.put(session_id, questions)
        choice_count = sum(1 for question in questions if question["kind"] == "c")
        open_count = len(questions) - choice_count
        return (
            "Interview registered: %d questions (%d choice, %d open). It renders under "
            "this reply; do not also write a ::grill line."
            % (len(questions), choice_count, open_count)
        )

    return next_steps_grill
