"""A loaded config keeps its own rate card when another config loads later."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from config import load_router_config, models_from_config  # noqa: E402


class PricingScopeTests(unittest.TestCase):
    def test_a_second_config_cannot_reprice_the_first(self):
        with tempfile.TemporaryDirectory() as tmp:
            routes = {"routes": {"quick": [{"provider": "p", "model": "m"}]}}
            first = Path(tmp) / "first.json"
            second = Path(tmp) / "second.json"
            first.write_text(json.dumps({**routes, "pricing": {"p/m": {"input": 3.0}}}), encoding="utf-8")
            second.write_text(json.dumps({**routes, "pricing": {"p/m": {"input": 9.0}}}), encoding="utf-8")
            one, _ = load_router_config(first)
            two, _ = load_router_config(second)
            self.assertEqual(models_from_config(one)[0].cost["input"], 3.0)
            self.assertEqual(models_from_config(two)[0].cost["input"], 9.0)


if __name__ == "__main__":
    unittest.main()
