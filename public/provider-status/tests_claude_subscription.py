"""Claude provider mapping on the listed Anthropic chip.

The catalog edition stays inside the plugin SDK. With no ANTHROPIC_API_KEY the
chip keeps its `no key` result; Claude Pro/Max quota is a personal-edition
feature because it reads Hermes' own account usage snapshot.
"""
from __future__ import annotations

import builtins
import importlib.util
import sys
import urllib.request
from pathlib import Path
from unittest.mock import patch

from tests_logout import _load_api

CLAUDE_IDS = (
    "claude", "claude-code", "claude-subscription",
    "claude-subscription-directsdk-experimental",
)


def test_claude_ids_map_to_the_anthropic_chip(tmp_path: Path) -> None:
    pa = _load_api(tmp_path)
    for name in CLAUDE_IDS:
        assert pa._HERMES_TO_PID[name] == "anthropic"

    path = Path(__file__).with_name("quota_bridge.py")
    spec = importlib.util.spec_from_file_location("ps_bridge_claude_public", path)
    bridge = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(bridge)
    for name in CLAUDE_IDS:
        assert bridge.provider_to_pid(name) == "anthropic"
    assert bridge.short_name("anthropic") == "Claude"


def test_no_key_never_reaches_core_or_starts_a_process(tmp_path: Path) -> None:
    pa = _load_api(tmp_path)
    real_import = builtins.__import__
    forbidden: list[str] = []

    def guard(name: str, *args, **kwargs):
        if name == "subprocess" or name.startswith("agent"):
            forbidden.append(name)
        return real_import(name, *args, **kwargs)

    with patch("builtins.__import__", side_effect=guard):
        status = pa.fetch_anthropic({})
    assert status == {"ok": False, "error": "no key", "label": "ANTHROPIC_API_KEY"}
    assert forbidden == []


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
