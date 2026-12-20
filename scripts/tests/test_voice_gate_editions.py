#!/usr/bin/env python3
"""Tests for Voice Gate's single source, edition parity and 1.5.0 modernization.

Run from the repo root with:

    python3 -m unittest scripts.tests.test_voice_gate_editions -v
"""
from __future__ import annotations

import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
PERSONAL = REPO / "personal" / "voice-gate"
PUBLIC = REPO / "public" / "voice-gate"
SOURCE = REPO / "source" / "voice-gate"
GENERATOR = REPO / "scripts" / "generate_voice_gate_editions.py"
PARITY = REPO / "scripts" / "check_voice_gate_editions.py"


class SingleSourceTest(unittest.TestCase):
    def test_canonical_source_and_scripts_exist(self):
        self.assertTrue(SOURCE.is_dir(), "missing canonical Voice Gate source directory")
        self.assertTrue((SOURCE / "common" / "__init__.py").is_file(), "missing canonical __init__.py")
        self.assertTrue((SOURCE / "common" / "desktop" / "plugin.js").is_file(), "missing canonical desktop/plugin.js")
        self.assertTrue((SOURCE / "common" / "tests").is_dir(), "missing canonical tests")
        self.assertTrue(GENERATOR.is_file(), "missing deterministic generator script")
        self.assertTrue(PARITY.is_file(), "missing parity check script")

    def test_generator_and_parity_check_are_clean(self):
        for script in (GENERATOR, PARITY):
            proc = subprocess.run(
                [sys.executable, str(script), "--check"],
                cwd=REPO,
                capture_output=True,
                text=True,
            )
            self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)

    def test_both_generated_trees_match_the_canonical_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            proc = subprocess.run(
                [sys.executable, str(GENERATOR), "--output-root", tmp],
                cwd=REPO,
                capture_output=True,
                text=True,
            )
            self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
            for edition, tree in (("personal", PERSONAL), ("public", PUBLIC)):
                generated = Path(tmp) / edition / "voice-gate"
                self.assertTrue(generated.is_dir(), f"generator did not produce {edition} tree")
                left = sorted(p.relative_to(generated).as_posix() for p in generated.rglob("*") if p.is_file())
                right = sorted(p.relative_to(tree).as_posix() for p in tree.rglob("*") if p.is_file())
                left = [rel for rel in left if "__pycache__" not in Path(rel).parts and ".pytest_cache" not in Path(rel).parts]
                right = [rel for rel in right if "__pycache__" not in Path(rel).parts and ".pytest_cache" not in Path(rel).parts]
                self.assertEqual(left, right, f"{edition} file list differs from generated tree")
                for rel in left:
                    self.assertEqual(
                        (generated / rel).read_bytes(),
                        (tree / rel).read_bytes(),
                        f"{edition}/{rel} differs from the generated tree",
                    )


class EditionCutsTest(unittest.TestCase):
    def test_public_omits_personal_tools_settings_and_skill(self):
        public_yaml = (PUBLIC / "plugin.yaml").read_text(encoding="utf-8")
        personal_yaml = (PERSONAL / "plugin.yaml").read_text(encoding="utf-8")
        for omitted in ("voice_gate_profile", "voice_gate_learn"):
            self.assertNotIn(omitted, public_yaml)
            self.assertIn(omitted, personal_yaml)
        self.assertNotIn("\n  profile:\n", public_yaml)
        self.assertIn("\n  profile:\n", personal_yaml)
        self.assertNotIn("\n  unattended_mode:\n", public_yaml)
        self.assertIn("\n  unattended_mode:\n", personal_yaml)
        for personal_agent in ("apply_herald", "apply_keeper", "apply_steward", "apply_tinker"):
            self.assertNotIn(f"\n  {personal_agent}:\n", public_yaml)
            self.assertIn(f"\n  {personal_agent}:\n", personal_yaml)
        self.assertFalse((PUBLIC / "skills").exists())
        self.assertTrue((PERSONAL / "skills" / "voice-profile-builder" / "SKILL.md").is_file())
        self.assertFalse((PUBLIC / "diagnostics.py").exists())
        self.assertTrue((PERSONAL / "diagnostics.py").is_file())

    def test_public_registers_only_public_tools_at_runtime(self):
        script = r"""
import importlib.util, sys
from pathlib import Path
root = Path(sys.argv[1])
spec = importlib.util.spec_from_file_location('vg_edition_probe', root / '__init__.py', submodule_search_locations=[str(root)])
mod = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = mod
spec.loader.exec_module(mod)
class Ctx:
    def __init__(self): self.tools = {}; self.hooks = {}; self.skills = []
    def get_config(self, key, default=None): return default
    def register_hook(self, name, fn): self.hooks[name] = fn
    def register_tool(self, name, toolset, schema, handler, **kw): self.tools[name] = handler
    def register_skill(self, *a, **k): self.skills.append(a[0] if a else k)
ctx = Ctx(); mod.register(ctx)
print(','.join(sorted(ctx.tools)))
print(','.join(sorted(ctx.skills)))
"""
        for edition, root, tools, skills in (
            ("personal", PERSONAL, {"voice_gate_check", "voice_gate_profile", "voice_gate_learn", "voice_gate_vale", "voice_gate_review"}, {"voice-profile-builder"}),
            ("public", PUBLIC, {"voice_gate_check", "voice_gate_vale", "voice_gate_review"}, set()),
        ):
            proc = subprocess.run([sys.executable, "-B", "-c", script, str(root)], capture_output=True, text=True)
            self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
            lines = proc.stdout.splitlines()
            self.assertEqual(set(lines[0].split(",")) if lines[0] else set(), tools, edition)
            self.assertEqual(set(lines[1].split(",")) if len(lines) > 1 and lines[1] else set(), skills, edition)


class ModernizationTest(unittest.TestCase):
    def test_private_truthy_import_is_gone_and_cron_context_is_used(self):
        for edition in (PERSONAL, PUBLIC):
            init = (edition / "__init__.py").read_text(encoding="utf-8")
            self.assertNotIn("is_truthy_value", init, edition)
            self.assertNotIn("from utils import", init, edition)
            self.assertIn("get_config", init, edition)
        personal_init = (PERSONAL / "__init__.py").read_text(encoding="utf-8")
        self.assertIn("current_cron_execution", personal_init)

    def test_desktop_settings_use_react_query_sdk_primitives_and_i18n(self):
        for edition in (PERSONAL, PUBLIC):
            page = (edition / "desktop" / "plugin.js").read_text(encoding="utf-8")
            for token in ("useQuery", "useMutation", "useQueryClient", "usePluginI18n",
                          "i18n.register", "Tip", "Skeleton", "ErrorState", "Separator",
                          "plugin.voice-gate.settings.changed", "invalidateQueries"):
                self.assertIn(token, page, f"{edition.name}: missing {token}")
            self.assertNotIn("hideAgentSettings", page, edition)
            self.assertNotIn("Promise.race", page, edition)
            self.assertNotIn("SETTINGS_TIMEOUT_MS", page, edition)
            self.assertIn("log:", page)
            self.assertIn("review:", page)

    def test_versions_badges_changelog_and_latest_entry_are_150(self):
        for edition in (PERSONAL, PUBLIC):
            yaml = (edition / "plugin.yaml").read_text(encoding="utf-8")
            self.assertRegex(yaml, r'(?m)^version: "1\.5\.0"$')
            self.assertIn('requires_hermes: ">=1.0.8"', yaml)
            self.assertRegex((edition / "README.md").read_text(encoding="utf-8"),
                             r"badge/version-1\.5\.0-blue")
        changelog = (REPO / "CHANGELOG.md").read_text(encoding="utf-8")
        self.assertRegex(changelog, r"(?m)^## \[voice-gate 1\.5\.0\] - ")
        self.assertIn("single source", changelog.lower())
        readme = (REPO / "README.md").read_text(encoding="utf-8")
        section = readme[readme.index("## Latest plugin update"):readme.index("\n## In the app", readme.index("## Latest plugin update"))]
        self.assertRegex(section, r"\*\*Voice Gate 1\.5\.0\*\*")
        self.assertNotRegex(section, r"\*\*Voice Gate 1\.4\.10\*\*")

    def test_generated_outputs_are_present_and_clean(self):
        proc = subprocess.run([sys.executable, str(PARITY), "--check"], cwd=REPO, capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        self.assertIn("parity", proc.stdout.lower())


if __name__ == "__main__":
    unittest.main()
