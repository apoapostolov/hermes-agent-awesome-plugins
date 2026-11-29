"""The pre-LLM hook must carry the estimated context into decide()."""

from __future__ import annotations

import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

PLUGIN = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PLUGIN))


def _load_plugin():
    name = "hermes_jev_routing_context_wiring"
    spec = importlib.util.spec_from_file_location(
        name, PLUGIN / "__init__.py", submodule_search_locations=[str(PLUGIN)]
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


plugin = _load_plugin()


class FakeCtx:
    def __init__(self, config_path):
        self.config_path = config_path

    def get_config(self, key, default=None):
        return {"mode": "shadow", "config_path": self.config_path}.get(key, default)


class ContextWiringTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        config_path = str(Path(self.tmp.name) / "router.json")
        plugin._LAST.clear()
        plugin._LAST["mode"] = "shadow"
        plugin._SESSIONS.clear()
        plugin._CTX = FakeCtx(config_path)

    def tearDown(self):
        plugin._CTX = None

    def test_estimated_context_reaches_decide(self):
        from decide import Analysis, RouteTarget, RouterConfig

        config = RouterConfig(routes={"standard": (RouteTarget("p", "mid"),)}, min_prompt_chars=0)
        settings = SimpleNamespace(
            history_turns=4, endpoint_env="X", endpoint="", jev_model="j",
            timeout_ms=1, task_kinds={},
        )
        captured = {}

        plugin._load = lambda path: (config, settings)
        plugin.apply_setting_overrides = lambda config, settings, present: (config, settings)
        plugin.should_skip = lambda *args, **kwargs: False
        plugin._env = lambda name: ""
        plugin.classify = lambda *args, **kwargs: Analysis("implement", 1.0, 1.0, 0.0, 0.9)
        plugin._spend = lambda config: None
        plugin.codex_eligibility = lambda *args, **kwargs: SimpleNamespace(notes=())
        plugin.read_codex_remaining = lambda: None
        plugin.models_from_config = lambda config: ()
        plugin.live_models = lambda rows: rows
        plugin.tier_index_for = lambda config, provider, model_id: None
        plugin.current_from = lambda kwargs: None
        plugin._context_estimate = lambda messages: 400_000
        plugin.decide = lambda *args, **kwargs: captured.update(kwargs)
        plugin.publish_route = lambda *args, **kwargs: None
        plugin.route_payload = lambda *args, **kwargs: {}

        plugin._pre_llm_call(
            session_id="s",
            user_message="a prompt long enough to route",
            conversation_history=[{"role": "user", "content": "x" * 40}],
        )
        self.assertEqual(captured.get("context_tokens"), 400_000)


if __name__ == "__main__":
    unittest.main()
