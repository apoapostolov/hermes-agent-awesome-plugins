"""Plugin settings reach live routing and every dry-route entry point."""

from __future__ import annotations

import importlib.util
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

PLUGIN = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PLUGIN))


def _load_plugin():
    name = "hermes_jev_routing_settings_wiring"
    spec = importlib.util.spec_from_file_location(
        name, PLUGIN / "__init__.py", submodule_search_locations=[str(PLUGIN)]
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


plugin = _load_plugin()

SETTINGS = {
    "endpoint": "https://plugin.example/v1",
    "jev_model": "plugin-model",
}


class FakeCtx:
    def __init__(self, config_path, values):
        self.config_path = config_path
        self.values = values
        self.tool = None

    def get_config(self, key, default=None):
        if key == "config_path":
            return self.config_path
        if key == "mode":
            return "shadow"
        return self.values.get(key, default)

    def register_hook(self, *args, **kwargs):
        return None

    def register_middleware(self, *args, **kwargs):
        return None

    def register_command(self, *args, **kwargs):
        return None

    def register_tool(self, **kwargs):
        self.tool = kwargs["handler"]


class SettingsWiringTests(unittest.TestCase):
    PROMPT = "a prompt long enough to route"

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.config_path = str(Path(self.tmp.name) / "router.json")
        env = mock.patch.dict(os.environ, {"ENDPOINT_URL": "https://env.example/v1"})
        env.start()
        self.addCleanup(env.stop)
        plugin._LAST.clear()
        plugin._LAST["mode"] = "shadow"
        plugin._LAST["prompt"] = self.PROMPT
        plugin._LAST["config_path"] = self.config_path
        plugin._SESSIONS.clear()
        plugin._LOADED.clear()
        plugin._CTX = None
        self._saved = {}
        self.addCleanup(self._restore)

    def _restore(self):
        plugin._CTX = None
        for name, original in self._saved.items():
            setattr(plugin, name, original)

    def _patch(self, name, value):
        self._saved[name] = getattr(plugin, name)
        setattr(plugin, name, value)

    def _stub(self, captured, values):
        from config import JevSettings
        from decide import Analysis, RouteTarget, RouterConfig

        settings = JevSettings(
            endpoint="https://file.example/v1",
            endpoint_env="ENDPOINT_URL",
            api_key_env="KEY_NAME",
            jev_model="file-model",
            timeout_ms=1,
        )
        config = RouterConfig(
            routes={"standard": (RouteTarget("p", "mid"),)},
            min_prompt_chars=0,
        )
        self._patch("_load", lambda path: (config, settings))
        self._patch(
            "classify",
            lambda *args, **kwargs: captured.update(kwargs) or Analysis("implement", 1.0, 1.0, 0.0, 0.9),
        )
        self._patch("_spend", lambda config: None)
        self._patch("codex_eligibility", lambda *args, **kwargs: SimpleNamespace(notes=()))
        self._patch("read_codex_remaining", lambda: None)
        self._patch("models_from_config", lambda config: ())
        self._patch("live_models", lambda rows: rows)
        self._patch("priced_current", lambda current, models: None)
        self._patch("tier_index_for", lambda config, provider, model_id: None)
        self._patch("_context_tokens", lambda agent, messages: None)
        self._patch("_cwd", lambda agent: "")
        self._patch("find_live_agent", lambda session_id: None)
        self._patch("decide", lambda *args, **kwargs: None)
        self._patch("sticky_keep", lambda *args, **kwargs: False)
        self._patch("should_skip", lambda *args, **kwargs: False)
        self._patch("maybe_switch", lambda *args, **kwargs: "skip")
        self._patch("should_hold_send", lambda *args, **kwargs: False)
        self._patch("action_glyph", lambda **kwargs: "")
        self._patch("publish_route", lambda *args, **kwargs: None)
        self._patch("route_payload", lambda *args, **kwargs: {})
        self._patch("explain", lambda analysis, decision, notes: "explained")
        plugin._CTX = FakeCtx(self.config_path, values)

    def test_live_route_prefers_the_plugin_endpoint(self):
        captured = {}
        self._stub(captured, SETTINGS)
        plugin._pre_llm_call(session_id="s", user_message=self.PROMPT)
        self.assertEqual(captured["endpoint"], "https://plugin.example/v1")
        self.assertEqual(captured["jev_model"], "plugin-model")

    def test_live_route_keeps_the_env_fallback_when_unset(self):
        captured = {}
        self._stub(captured, {})
        plugin._pre_llm_call(session_id="s", user_message=self.PROMPT)
        self.assertEqual(captured["endpoint"], "https://env.example/v1")
        self.assertEqual(captured["jev_model"], "file-model")

    def test_dry_route_entry_points_use_the_plugin_endpoint(self):
        captured = {}
        self._stub(captured, SETTINGS)
        ctx = FakeCtx(self.config_path, SETTINGS)
        plugin.register(ctx)
        calls = (
            lambda: plugin._command(f"route {self.PROMPT}"),
            lambda: plugin._command("why"),
            lambda: ctx.tool({"text": self.PROMPT}),
        )
        for invoke in calls:
            captured.clear()
            invoke()
            self.assertEqual(captured["endpoint"], "https://plugin.example/v1")
            self.assertEqual(captured["jev_model"], "plugin-model")

    def test_dry_route_keeps_the_env_fallback_when_unset(self):
        captured = {}
        self._stub(captured, {})
        plugin._dry_route(self.PROMPT)
        self.assertEqual(captured["endpoint"], "https://env.example/v1")
        self.assertEqual(captured["jev_model"], "file-model")


if __name__ == "__main__":
    unittest.main()
