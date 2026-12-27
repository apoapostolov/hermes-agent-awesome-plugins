"""Custom provider backend tests.

Drive the real /config, /meta and /status handlers with a custom provider row.
Run: python tests_custom_providers.py
"""
from __future__ import annotations

import json
from pathlib import Path

from tests_logout import _load_api


def _seed(tmp_path: Path):
    pa = _load_api(tmp_path)
    pa.HERMES_HOME = tmp_path
    pa.TOMBSTONE_PATH = tmp_path / "removed.json"
    (tmp_path / "config.yaml").write_text("{}\n", encoding="utf-8")
    return pa


def test_custom_provider_round_trip(tmp_path: Path) -> None:
    pa = _seed(tmp_path)
    pa.update_config(pa.ConfigUpdate(
        providers={
            "custom-1": pa.ProviderConfig(
                custom=True,
                name="  Local Relay  ",
                endpoint_type="openai-compatible",
                endpoint_url="  https://relay.example.test/v1  ",
                enabled=True,
            ),
        },
        order=["custom-1"],
    ))

    saved = json.loads(pa.CONFIG_PATH.read_text(encoding="utf-8"))
    custom = saved["providers"]["custom-1"]
    assert custom["custom"] is True
    assert custom["name"] == "Local Relay"
    assert custom["endpoint_type"] == "openai-compatible"
    assert custom["endpoint_url"] == "https://relay.example.test/v1"
    assert saved["order"] == ["custom-1"]

    meta = pa.get_meta()["custom-1"]
    assert meta["custom"] is True
    assert meta["name"] == "Local Relay"
    assert meta["env"] == ["CUSTOM_1_API_KEY"]
    assert meta["has_env"] is False
    assert meta["endpoint_url"] == "https://relay.example.test/v1"

    status = pa.get_status()["custom-1"]
    assert status["enabled"] is True
    assert status["custom"] is True
    assert status["name"] == "Local Relay"
    assert status["endpoint_type"] == "openai-compatible"


def test_custom_provider_partial_name_and_invalid_type(tmp_path: Path) -> None:
    pa = _seed(tmp_path)
    pa.CONFIG_PATH.write_text(json.dumps({
        "providers": {
            "custom-2": {
                "custom": True,
                "name": "Old Name",
                "endpoint_type": "bogus",
                "endpoint_url": "http://localhost:11434/v1",
            },
        },
        "order": ["custom-2"],
    }), encoding="utf-8")

    pa.update_config(pa.ConfigUpdate(
        providers={"custom-2": pa.ProviderConfig(name="New Name")},
        order=["custom-2"],
    ))
    saved = json.loads(pa.CONFIG_PATH.read_text(encoding="utf-8"))["providers"]["custom-2"]
    assert saved["name"] == "New Name"
    assert saved["endpoint_type"] == "custom"
    assert saved["endpoint_url"] == "http://localhost:11434/v1"

    pa.update_config(pa.ConfigUpdate(
        providers={"custom-2": pa.ProviderConfig(endpoint_type="anthropic-compatible")},
        order=["custom-2"],
    ))
    saved = json.loads(pa.CONFIG_PATH.read_text(encoding="utf-8"))["providers"]["custom-2"]
    assert saved["endpoint_type"] == "anthropic-compatible"


def test_legacy_custom_fields_are_read_and_migrated(tmp_path: Path) -> None:
    pa = _seed(tmp_path)
    pa.CONFIG_PATH.write_text(json.dumps({
        "providers": {
            "custom-4": {
                "email": "Legacy Relay",
                "client_id": json.dumps({"endpoint_type": "anthropic-compatible", "endpoint_url": "https://legacy.example/v1"}),
                "enabled": True,
                "pool": [],
            },
        },
        "order": [],
    }), encoding="utf-8")
    meta = pa.get_meta()["custom-4"]
    assert meta["name"] == "Legacy Relay"
    assert meta["endpoint_type"] == "anthropic-compatible"
    assert meta["endpoint_url"] == "https://legacy.example/v1"
    pa.update_config(pa.ConfigUpdate(
        providers={"custom-4": pa.ProviderConfig(name="Renamed Relay", email="Renamed Relay")},
        order=[],
    ))
    saved = json.loads(pa.CONFIG_PATH.read_text(encoding="utf-8"))["providers"]["custom-4"]
    assert saved["name"] == "Renamed Relay"
    assert "custom-4" in pa.load_config()["providers"]


def test_cold_status_uses_disk_snapshot_without_fetching(tmp_path: Path) -> None:
    import shutil
    pa = _seed(tmp_path)
    shutil.copy(Path(__file__).with_name("quota_bridge.py"), tmp_path / "quota_bridge.py")
    (tmp_path / "config.json").write_text(json.dumps({
        "providers": {"glm": {"enabled": True, "pool": ["synthetic"]}},
        "order": ["glm"],
    }), encoding="utf-8")
    (tmp_path / "quota-cache.json").write_text(json.dumps({
        "updated_at": 1,
        "providers": {"glm": {"id": "glm", "name": "GLM", "ok": True, "percent": 42.0}},
    }), encoding="utf-8")
    pa._disk_cache_hydrated_for = None
    pa._cache.clear()
    pa._last_good.clear()
    out = pa.get_status()["glm"]
    assert out["ok"] is True
    assert out["percent"] == 42.0
    assert out["stale"] is True


def test_custom_provider_keeps_multiple_api_keys(tmp_path: Path) -> None:
    pa = _seed(tmp_path)
    pa.update_config(pa.ConfigUpdate(
        providers={
            "custom-3": pa.ProviderConfig(
                custom=True,
                name="Multi Key Relay",
                endpoint_type="custom",
                endpoint_url="http://localhost:8080/v1",
                enabled=True,
                pool=["custom-key-1", "custom-key-2"],
                pool_index=0,
            ),
        },
        order=["custom-3"],
    ))
    saved = json.loads(pa.CONFIG_PATH.read_text(encoding="utf-8"))["providers"]["custom-3"]
    assert saved["pool"] == ["custom-key-1", "custom-key-2"]
    meta = pa.get_meta()["custom-3"]
    assert meta["env"] == ["CUSTOM_3_API_KEY"]
    assert meta["has_env"] is True


if __name__ == "__main__":
    import pytest
    raise SystemExit(pytest.main([__file__, "-v"]))
