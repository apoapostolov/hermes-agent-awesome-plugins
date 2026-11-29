"""A set plugin setting replaces the JSON value. An unset key leaves the file alone."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from dataclasses import dataclass  # noqa: E402

from decide import Cache, FreePool, RouterConfig  # noqa: E402
from settings_override import apply_setting_overrides, present_settings  # noqa: E402


@dataclass
class Settings:
    timeout_ms: int = 3500
    history_turns: int = 4
    endpoint: str = "https://api.typesafe.ai/v1/systemone"
    jev_model: str = "jev-latest"


class OverrideTests(unittest.TestCase):
    def test_unset_keys_do_not_clobber_the_file(self):
        config = RouterConfig(routes={}, confidence_threshold=0.4, confirm_tiers=("premium",))
        settings = Settings()
        routed_config, routed = apply_setting_overrides(config, settings, {})
        self.assertEqual(routed_config.confidence_threshold, 0.4)
        self.assertEqual(routed_config.confirm_tiers, ("premium",))
        self.assertEqual(routed.timeout_ms, 3500)

    def test_a_set_threshold_replaces_the_file(self):
        config = RouterConfig(routes={}, confidence_threshold=0.4, free=FreePool(enabled=True, policy="fallback-only"))
        settings = Settings()
        routed_config, routed = apply_setting_overrides(
            config,
            settings,
            {"confidence_threshold": 0.2, "free_policy": "prefer", "timeout_ms": 8000},
        )
        self.assertEqual(routed_config.confidence_threshold, 0.2)
        self.assertEqual(routed_config.free.policy, "prefer")
        self.assertTrue(routed_config.free.enabled)
        self.assertEqual(routed.timeout_ms, 8000)
        self.assertIsInstance(routed_config.cache, Cache)

    def test_endpoint_and_model_settings_replace_the_file(self):
        config = RouterConfig(routes={})
        settings = Settings()
        _config, routed = apply_setting_overrides(
            config,
            settings,
            {
                "endpoint": "https://opencode.ai/inference/go/systemone/v1/systemone",
                "jev_model": "jev-1.14",
            },
        )
        self.assertEqual(routed.endpoint, "https://opencode.ai/inference/go/systemone/v1/systemone")
        self.assertEqual(routed.jev_model, "jev-1.14")

    def test_unset_endpoint_and_model_leave_the_file_alone(self):
        config = RouterConfig(routes={})
        settings = Settings(
            endpoint="https://file.example/v1/systemone",
            jev_model="file-model",
        )
        _config, routed = apply_setting_overrides(config, settings, {"timeout_ms": 8000})
        self.assertEqual(routed.endpoint, "https://file.example/v1/systemone")
        self.assertEqual(routed.jev_model, "file-model")

    def test_overrides_leave_the_cached_objects_untouched(self):
        config = RouterConfig(routes={}, confidence_threshold=0.4)
        settings = Settings(endpoint="https://file.example/v1", jev_model="file-model")
        routed_config, routed = apply_setting_overrides(
            config,
            settings,
            {
                "confidence_threshold": 0.2,
                "endpoint": "https://plugin.example/v1",
                "jev_model": "plugin-model",
            },
        )
        self.assertEqual(config.confidence_threshold, 0.4)
        self.assertEqual(settings.endpoint, "https://file.example/v1")
        self.assertEqual(settings.jev_model, "file-model")
        self.assertEqual(routed_config.confidence_threshold, 0.2)
        self.assertEqual(routed.endpoint, "https://plugin.example/v1")
        self.assertEqual(routed.jev_model, "plugin-model")

    def test_cleared_keys_revert_to_the_file_values_on_the_next_call(self):
        settings = Settings(endpoint="https://file.example/v1", jev_model="file-model")
        apply_setting_overrides(
            RouterConfig(routes={}),
            settings,
            {"endpoint": "https://plugin.example/v1", "jev_model": "plugin-model"},
        )
        _config, routed = apply_setting_overrides(
            RouterConfig(routes={}), settings, {"timeout_ms": 8000}
        )
        self.assertEqual(routed.endpoint, "https://file.example/v1")
        self.assertEqual(routed.jev_model, "file-model")

    def test_present_settings_reads_endpoint_and_model(self):
        class Ctx:
            def get_config(self, key, default):
                return {
                    "endpoint": "https://opencode.ai/inference/go/systemone/v1/systemone",
                    "jev_model": "jev-1.14",
                }.get(key, default)

        found = present_settings(Ctx())
        self.assertEqual(found["endpoint"], "https://opencode.ai/inference/go/systemone/v1/systemone")
        self.assertEqual(found["jev_model"], "jev-1.14")


if __name__ == "__main__":
    unittest.main()
