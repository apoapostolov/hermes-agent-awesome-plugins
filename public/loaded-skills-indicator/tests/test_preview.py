"""Backend tests for the skill Markdown preview (/files and /file)."""
from __future__ import annotations

import os
import shutil
import tempfile
import unittest
from pathlib import Path

from support import load_api


class PreviewTests(unittest.TestCase):
    def setUp(self):
        self.api = load_api()
        self._orig_home = self.api._hermes_home
        self._orig_roots = self.api._skill_roots
        self.tmp = Path(tempfile.mkdtemp(prefix="lsi-preview-"))
        self.home1 = self.tmp / "home1"
        self.home2 = self.tmp / "home2"
        self.skills = self.home1 / "skills"
        self.skill = self.skills / "research" / "demo-skill"
        (self.skill / "references").mkdir(parents=True)
        (self.skill / "templates").mkdir(parents=True)
        (self.skill / ".hidden").mkdir(parents=True)
        (self.skill / "SKILL.md").write_text(
            "---\nname: demo-skill\ndescription: A demo skill.\n---\n# Demo\n\nFull rules.\n",
            encoding="utf-8",
        )
        (self.skill / "README.md").write_text("# Root doc\n", encoding="utf-8")
        (self.skill / "references" / "a.md").write_text("# Ref A\n", encoding="utf-8")
        (self.skill / "references" / "deep").mkdir(exist_ok=True)
        (self.skill / "references" / "deep" / "b.md").write_text("# Deep B\n", encoding="utf-8")
        (self.skill / "templates" / "t.md").write_text("# Template\n", encoding="utf-8")
        (self.skill / ".hidden" / "secret.md").write_text("hidden", encoding="utf-8")
        (self.skill / "notes.txt").write_text("not markdown", encoding="utf-8")
        # A nested SKILL.md belongs to its own skill, not to demo-skill's docs.
        (self.skill / "child").mkdir(exist_ok=True)
        (self.skill / "child" / "SKILL.md").write_text("---\nname: child-skill\n---\n# Child\n", encoding="utf-8")
        # A symlink that escapes the skill folder must never be readable.
        outside = self.tmp / "outside.md"
        outside.write_text("SECRET", encoding="utf-8")
        try:
            (self.skill / "references" / "escape.md").symlink_to(outside)
        except (OSError, NotImplementedError):
            pass
        # Plugin-provided skill, qualified as demo-plugin:plugin-skill.
        pskill = self.home1 / "plugins" / "demo-plugin" / "skills" / "plugin-skill"
        pskill.mkdir(parents=True)
        (pskill / "SKILL.md").write_text("---\nname: plugin-skill\n---\n# Plugin\n", encoding="utf-8")
        (pskill / "references").mkdir(exist_ok=True)
        (pskill / "references" / "p.md").write_text("# Plugin ref\n", encoding="utf-8")
        # Second profile: a different skill under the same name.
        other = self.home2 / "skills" / "demo-skill"
        other.mkdir(parents=True)
        (other / "SKILL.md").write_text("---\nname: demo-skill\n---\n# Other profile\n", encoding="utf-8")
        self._patch_home(self.home1)

    def tearDown(self):
        self.api._hermes_home = self._orig_home
        self.api._skill_roots = self._orig_roots
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _patch_home(self, home: Path):
        self.api._hermes_home = lambda: home
        self.api._skill_roots = lambda: [home / "skills"]
        self.api._plugin_skill_roots = lambda: [
            (entry.name, entry / "skills")
            for entry in sorted((home / "plugins").iterdir())
            if entry.is_dir() and (entry / "skills").is_dir()
        ] if (home / "plugins").is_dir() else []
        self.api._catalog_cache.clear()

    def test_resolve_aliases(self):
        self.assertEqual(self.api._resolve_skill("demo-skill")["name"], "demo-skill")
        self.assertEqual(self.api._resolve_skill("/demo-skill")["name"], "demo-skill")
        self.assertEqual(self.api._resolve_skill("research/demo-skill")["name"], "demo-skill")
        self.assertIsNotNone(self.api._resolve_skill("demo-plugin:plugin-skill"))
        self.assertIsNone(self.api._resolve_skill("does-not-exist"))

    def test_files_order_and_exclusions(self):
        res = self.api.files("demo-skill")
        self.assertTrue(res["ok"])
        paths = [f["path"] for f in res["files"]]
        self.assertEqual(paths[0], "SKILL.md")
        self.assertEqual(res["main"], "SKILL.md")
        self.assertIn("README.md", paths)
        self.assertIn("references/a.md", paths)
        self.assertIn("references/deep/b.md", paths)
        self.assertIn("templates/t.md", paths)
        self.assertNotIn("child/SKILL.md", paths)
        self.assertNotIn(".hidden/secret.md", paths)
        self.assertNotIn("notes.txt", paths)
        self.assertNotIn("references/escape.md", paths)
        # Root docs come before subfolder docs.
        self.assertLess(paths.index("README.md"), paths.index("references/a.md"))
        sections = {f["path"]: f["section"] for f in res["files"]}
        self.assertEqual(sections["SKILL.md"], "Main")
        self.assertEqual(sections["references/a.md"], "references/")

    def test_file_content_and_guards(self):
        main = self.api.file("demo-skill", "SKILL.md")
        self.assertTrue(main["ok"])
        self.assertIn("Full rules.", main["content"])
        self.assertEqual(main["path"], "SKILL.md")
        ref = self.api.file("demo-skill", "references/a.md")
        self.assertEqual(ref["content"], "# Ref A\n")
        for bad in ("../outside.md", "/nonexistent/system/file", "references/../../outside.md", "notes.txt", "references/escape.md"):
            r = self.api.file("demo-skill", bad)
            self.assertFalse(r["ok"], bad)
        self.assertFalse(self.api.file("unknown-skill", "SKILL.md")["ok"])
        self.assertFalse(self.api.files("unknown-skill")["ok"])

    def test_plugin_qualified_file(self):
        res = self.api.files("demo-plugin:plugin-skill")
        self.assertTrue(res["ok"])
        self.assertEqual([f["path"] for f in res["files"]], ["SKILL.md", "references/p.md"])
        doc = self.api.file("demo-plugin:plugin-skill", "references/p.md")
        self.assertEqual(doc["content"], "# Plugin ref\n")

    def test_profile_scoped_cache(self):
        r1 = self.api.file("demo-skill", "SKILL.md")
        self.assertIn("Full rules.", r1["content"])
        self._patch_home(self.home2)
        r2 = self.api.file("demo-skill", "SKILL.md")
        self.assertIn("Other profile", r2["content"])


if __name__ == "__main__":
    unittest.main()
