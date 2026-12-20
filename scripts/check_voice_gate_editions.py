#!/usr/bin/env python3
"""Regenerate Voice Gate in a temporary directory and check edition parity.

Exits nonzero when either committed tree differs from the canonical source, so
local work and CI catch hand edits or a forgotten regeneration.  Accepts
``--check`` as a friendly alias because it is always a check.

    python scripts/check_voice_gate_editions.py
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))

import generate_voice_gate_editions as generator


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="accepted for symmetry; parity is always checked")
    args = parser.parse_args(argv)
    differences = generator.check_against(REPO)
    if differences:
        print("Voice Gate edition parity FAILED:")
        for line in differences:
            print(f"  {line}")
        print("Run python scripts/generate_voice_gate_editions.py to refresh both trees.")
        return 1
    print("Voice Gate edition parity: OK (personal and public match source/voice-gate).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
