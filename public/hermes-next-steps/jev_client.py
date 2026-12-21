"""Internal TypeSafe Jev classifier client for Next Steps.

The classification call goes straight from this plugin to TypeSafe. It does not
dispatch to another plugin's tool and does not depend on a ranker plugin being
loaded. The key lives in the host secret scope under ``TYPESAFE_API_KEY``; the
declared ``jev_api_key`` setting maps to that name. The key is never logged,
returned, or written into a reply.
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from typing import Any, Callable, Mapping

API_KEY_SETTING = "jev_api_key"
API_KEY_ENV = "TYPESAFE_API_KEY"
DEFAULT_ENDPOINT = "https://api.typesafe.ai/v1/systemone"
DEFAULT_MODEL = "jev-latest"
DEFAULT_TIMEOUT = 10.0
CONTRACT = "assess/v1"

# Cloudflare's Browser Integrity Check rejects urllib's default client
# signature on the TypeSafe zone, so this header is required for the endpoint
# to answer at all.
USER_AGENT = (
    "hermes-next-steps (+https://github.com/apoapostolov/hermes-agent-awesome-plugins)"
)

Transport = Callable[[str, Mapping[str, str], bytes, float], Any]


class JevError(RuntimeError):
    """A local or provider failure that callers can fail closed on."""


def host_secret_scope() -> Any:
    """The host's profile-aware secret helper, or None outside Hermes.

    Only a failed import counts as outside the host. A host that has the module
    but raises is reporting a scoping problem, so that error must reach the
    caller instead of falling back to another profile's process environment.
    """
    try:
        from agent import secret_scope  # type: ignore
    except ImportError:
        return None
    return secret_scope


def api_key(ctx: Any = None) -> str:
    """Read the declared key from settings or the host scope, never from a reply."""
    value = ""
    if ctx is not None and hasattr(ctx, "get_config"):
        try:
            value = ctx.get_config(API_KEY_SETTING, "")
        except Exception:
            value = ""
    if value:
        return str(value).strip()
    scope = host_secret_scope()
    if scope is None:
        return str(os.environ.get(API_KEY_ENV, "") or "").strip()
    return str(scope.get_secret(API_KEY_ENV, "") or "").strip()


def urllib_transport(url: str, headers: Mapping[str, str], body: bytes, timeout: float) -> dict:
    request = urllib.request.Request(
        url, data=body, headers=dict(headers), method="POST"
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read()
    except urllib.error.HTTPError as exc:
        detail = exc.code
        exc.close()
        raise JevError(f"TypeSafe HTTP {detail}") from None
    except (urllib.error.URLError, TimeoutError) as exc:
        raise JevError("TypeSafe request failed") from exc
    try:
        payload = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise JevError("TypeSafe returned invalid JSON") from None
    if not isinstance(payload, dict):
        raise JevError("TypeSafe returned a non-object response")
    return payload


def ask(
    args: Mapping[str, Any],
    *,
    api_key: str,
    transport: Transport = urllib_transport,
    endpoint: str = DEFAULT_ENDPOINT,
    model: str = DEFAULT_MODEL,
    timeout: float = DEFAULT_TIMEOUT,
) -> dict:
    """Ask one typed Jev envelope and return answers in the assess contract shape."""
    key = str(api_key or "").strip()
    if not key:
        raise JevError("missing TypeSafe key")
    state = args.get("state")
    questions = args.get("questions")
    if not isinstance(questions, dict) or not questions:
        raise JevError("questions must be a non-empty object")
    payload = {"state": state, "model": model, "questions": questions}
    body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False, default=str).encode("utf-8")
    headers = {
        "Authorization": "Bearer " + key,
        "Accept": "application/json",
        "Content-Type": "application/json",
        "User-Agent": USER_AGENT,
    }
    response = transport(endpoint, headers, body, max(float(timeout), 1.0))
    answers = response.get("answers")
    if not isinstance(answers, dict) or not answers:
        raise JevError("TypeSafe response is missing answers")
    missing = [name for name in questions if name not in answers]
    if missing:
        raise JevError("TypeSafe response is missing answers for: " + ", ".join(missing))
    return {
        "answers": answers,
        "contract": CONTRACT,
        "model": str(response.get("model") or model),
        "ok": True,
    }


def dispatcher(ctx: Any = None, *, transport: Transport = urllib_transport, api_key: str | None = None) -> Callable[[str, dict], dict]:
    """Build the ``dispatch(tool_name, args)`` shape the policy modules expect.

    The tool name is ignored: there is no external classifier. Keeping the shape
    lets the same question builder serve the tool and the reply hook.
    """
    key = api_key if api_key is not None else globals()["api_key"](ctx)

    def dispatch(_name: str, args: dict) -> dict:
        return ask(args, api_key=key, transport=transport)

    return dispatch
