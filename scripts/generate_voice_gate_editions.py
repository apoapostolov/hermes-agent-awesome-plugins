#!/usr/bin/env python3
"""Generate both Voice Gate editions from the one canonical source tree.

The source lives under ``source/voice-gate``: ``common/`` holds every shared or
marker-gated file, and ``editions/<edition>/`` holds files that belong only to
one edition.  The generator is deterministic and writes the committed trees in
``personal/voice-gate`` and ``public/voice-gate``; the catalog installs one
subdirectory at a pinned SHA, so those output trees must exist in git.

Edition markers are ordinary comment lines understood by this script::

    # @if personal
    personal-only content
    # @else
    public-only content
    # @endif

The same syntax works with ``//`` and ``<!-- ... -->`` comments.  JSON files use
the generator's ``PUBLIC_OMITTED_SETTINGS`` filter because JSON has no comments.

Usage from the repository root::

    python scripts/generate_voice_gate_editions.py
    python scripts/generate_voice_gate_editions.py --check
    python scripts/generate_voice_gate_editions.py --output-root /tmp/out
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SOURCE = REPO / "source" / "voice-gate"
COMMON = SOURCE / "common"
EDITIONS = ("personal", "public")
BINARY_SUFFIXES = {".png", ".jpg", ".jpeg", ".gif", ".ico", ".pdf", ".zip", ".bin"}
PUBLIC_OMITTED_SETTINGS = {
    "profile",
    "unattended_mode",
    "apply_herald",
    "apply_keeper",
    "apply_steward",
    "apply_tinker",
}
DIRECTIVE = re.compile(
    r"^\s*(?:#|//|<!--)\s*@(if|else|endif)(?:\s+(personal|public))?\s*(?:-->)?\s*$"
)


def render_text(text: str, edition: str) -> str:
    """Filter one text file through its edition markers."""
    output: list[str] = []
    frames: list[dict[str, bool]] = []
    active = True
    for line in text.splitlines(keepends=True):
        match = DIRECTIVE.match(line)
        if match:
            directive, condition = match.group(1), match.group(2)
            if directive == "if":
                if condition not in EDITIONS:
                    raise ValueError(f"marker @if needs personal or public, got {condition!r}")
                parent = active
                branch = condition == edition
                frames.append({"parent": parent, "active": parent and branch, "taken": branch})
                active = parent and branch
            elif directive == "else":
                if not frames:
                    raise ValueError("@else outside a marker block")
                frame = frames[-1]
                frame["active"] = frame["parent"] and not frame["taken"]
                frame["taken"] = True
                active = frame["active"]
            else:
                if not frames:
                    raise ValueError("@endif outside a marker block")
                frame = frames.pop()
                active = frame["parent"]
            continue
        if active:
            output.append(line)
    if frames:
        raise ValueError("unterminated @if marker block")
    return "".join(output)


def _files(root: Path) -> list[Path]:
    return sorted(
        path
        for path in root.rglob("*")
        if path.is_file() and "__pycache__" not in path.parts and ".pytest_cache" not in path.parts
    )


def _render_file(relative: Path, edition: str) -> bytes:
    path = COMMON / relative
    raw = path.read_bytes()
    if path.suffix.lower() in BINARY_SUFFIXES:
        return raw
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw
    if relative == Path("settings_copy.json"):
        data = json.loads(text)
        if edition == "public":
            data = {key: value for key, value in data.items() if key not in PUBLIC_OMITTED_SETTINGS}
        return (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    return render_text(text, edition).encode("utf-8")


def render_edition(edition: str, target: Path) -> None:
    """Write one complete edition tree into ``target``."""
    if target.exists():
        shutil.rmtree(target)
    target.mkdir(parents=True)
    for path in _files(COMMON):
        relative = path.relative_to(COMMON)
        destination = target / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(_render_file(relative, edition))
    overlay = SOURCE / "editions" / edition
    if overlay.is_dir():
        for path in _files(overlay):
            relative = path.relative_to(overlay)
            destination = target / relative
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(path.read_bytes())


def render_all(root: Path) -> dict[str, Path]:
    """Generate both editions under ``root/<edition>/voice-gate``."""
    outputs = {}
    for edition in EDITIONS:
        target = Path(root) / edition / "voice-gate"
        render_edition(edition, target)
        outputs[edition] = target
    return outputs


def compare_tree(expected: Path, actual: Path) -> list[str]:
    expected_files = {p.relative_to(expected).as_posix() for p in _files(expected)}
    actual_files = {p.relative_to(actual).as_posix() for p in _files(actual)} if actual.is_dir() else set()
    differences = [f"missing: {rel}" for rel in sorted(expected_files - actual_files)]
    differences += [f"extra: {rel}" for rel in sorted(actual_files - expected_files)]
    for rel in sorted(expected_files & actual_files):
        if (expected / rel).read_bytes() != (actual / rel).read_bytes():
            differences.append(f"stale: {rel}")
    return differences


def check_against(root: Path) -> list[str]:
    """Regenerate in a temporary directory and compare with ``root``'s trees."""
    differences: list[str] = []
    with tempfile.TemporaryDirectory(prefix="voice-gate-parity-") as tmp:
        generated = render_all(Path(tmp))
        for edition in EDITIONS:
            actual = Path(root) / edition / "voice-gate"
            for line in compare_tree(generated[edition], actual):
                differences.append(f"{edition}/{line}")
    return differences


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="verify generated trees without writing them")
    parser.add_argument("--output-root", default=str(REPO), help="directory containing personal/ and public/")
    args = parser.parse_args(argv)
    root = Path(args.output_root)
    if args.check:
        differences = check_against(root)
        if differences:
            print("Voice Gate editions are stale; run scripts/generate_voice_gate_editions.py:")
            for line in differences:
                print(f"  {line}")
            return 1
        print("Voice Gate editions match source/voice-gate (personal and public).")
        return 0
    outputs = render_all(root)
    for edition, path in outputs.items():
        count = len(_files(path))
        print(f"Generated {edition}: {path} ({count} files)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
