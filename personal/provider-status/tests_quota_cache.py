"""Parallel quota-cache writes keep every provider row."""
from __future__ import annotations

import importlib.util
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


def _bridge(edition: str):
    path = Path(__file__).with_name("quota_bridge.py")
    spec = importlib.util.spec_from_file_location(f"ps_cache_test_{edition}", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_parallel_upserts_keep_every_provider(tmp_path: Path) -> None:
    bridge = _bridge("editions")

    def write(index: int) -> None:
        pid = f"provider-{index}"
        bridge.upsert(tmp_path, pid, {"ok": True, "percent": index * 7})

    with ThreadPoolExecutor(max_workers=12) as pool:
        list(pool.map(write, range(12)))

    providers = bridge.load(tmp_path)["providers"]
    assert set(providers) == {f"provider-{i}" for i in range(12)}
    assert all(row["percent"] is not None for row in providers.values())
