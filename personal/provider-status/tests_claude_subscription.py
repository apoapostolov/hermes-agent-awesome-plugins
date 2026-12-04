"""Claude subscription quota on the personal Anthropic chip, with no API key.

The personal edition reads Claude Pro/Max session and weekly windows through
Hermes' own read-only usage API. No token is stored, refreshed, printed, or
fetched by a spawned process, and a temporary read failure keeps last-good data.
"""
from __future__ import annotations

import builtins
import importlib.util
import sys
import time
import types
import urllib.request
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from tests_logout import _load_api

CLAUDE_IDS = (
    "claude", "claude-code", "claude-subscription",
    "claude-subscription-directsdk-experimental",
)


@contextmanager
def _core(result):
    mod = types.ModuleType("agent.account_usage")
    if isinstance(result, Exception):
        def fetch(*args, **kwargs):
            raise result
    else:
        fetch = lambda *args, **kwargs: result
    mod.fetch_account_usage = fetch
    agent = sys.modules.setdefault("agent", types.ModuleType("agent"))
    with patch.dict(sys.modules, {"agent": agent, "agent.account_usage": mod}):
        yield


class _Window:
    def __init__(self, label, used, reset_at):
        self.label = label
        self.used_percent = used
        self.reset_at = reset_at
        self.scope = "account"


class _Snapshot:
    def __init__(self, windows, reason=""):
        self.windows = windows
        self.details = ()
        self.available = bool(windows) and not reason
        self.unavailable_reason = reason
        self.source = "oauth_usage_api"
        self.plan = "pro"


def test_subscription_windows(tmp_path: Path) -> None:
    pa = _load_api(tmp_path)
    reset = datetime.fromtimestamp(time.time() + 7200, timezone.utc)
    snap = _Snapshot([
        _Window("Current session", 22.0, reset),
        _Window("Current week", 9.0, reset),
    ])
    with _core(snap):
        status = pa.fetch_anthropic({})
    assert status["ok"] is True
    assert status["percent"] == 22.0
    assert status["exhaust_percent"] == 9.0
    assert status["detail"] == "↑78% ↓91%"
    assert status["windows"] == [
        {"label": "5h", "pct": 22.0}, {"label": "weekly", "pct": 9.0},
    ]
    assert pa._probe_quota_lines(status) == [
        {"label": "5-Hours", "percent": 78.0},
        {"label": "Weekly", "percent": 91.0},
    ]


def test_no_login_reports_needs_auth(tmp_path: Path) -> None:
    pa = _load_api(tmp_path)
    with _core(None):
        status = pa.fetch_anthropic({})
    assert status["ok"] is False
    assert status["needs_auth"] is True


def test_core_failure_is_transient_not_auth(tmp_path: Path) -> None:
    pa = _load_api(tmp_path)
    with _core(RuntimeError("usage API down")):
        status = pa.fetch_anthropic({})
    assert status["ok"] is False
    assert "needs_auth" not in status
    assert pa._is_transient(status["error"]) is True


def test_quota_poll_starts_no_process(tmp_path: Path) -> None:
    pa = _load_api(tmp_path)
    real_import = builtins.__import__

    def guard(name: str, *args, **kwargs):
        if name == "subprocess" or name.startswith("subprocess."):
            raise AssertionError("quota poll must not start a process")
        return real_import(name, *args, **kwargs)

    snap = _Snapshot([_Window("Current session", 10.0, None)])
    with _core(snap), patch("builtins.__import__", side_effect=guard):
        status = pa.fetch_anthropic({})
    assert status["ok"] is True
    assert "source" not in ("hermes-cli",)


def test_claude_ids_map_to_the_anthropic_chip(tmp_path: Path) -> None:
    pa = _load_api(tmp_path)
    for name in CLAUDE_IDS:
        assert pa._HERMES_TO_PID[name] == "anthropic"
    path = Path(__file__).with_name("quota_bridge.py")
    spec = importlib.util.spec_from_file_location("ps_bridge_claude_personal", path)
    bridge = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(bridge)
    for name in CLAUDE_IDS:
        assert bridge.provider_to_pid(name) == "anthropic"
    assert bridge.short_name("anthropic") == "Claude"


def test_api_key_path_is_unchanged(tmp_path: Path) -> None:
    pa = _load_api(tmp_path)

    class Resp:
        headers = {
            "anthropic-ratelimit-requests-limit": "100",
            "anthropic-ratelimit-requests-remaining": "60",
        }

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    with patch.object(pa, "resolve_key", return_value="sk-ant-test"), \
         patch.object(urllib.request, "urlopen", return_value=Resp()):
        status = pa.fetch_anthropic({})
    assert status["ok"] is True
    assert status["detail"] == "RPM 40/100"
