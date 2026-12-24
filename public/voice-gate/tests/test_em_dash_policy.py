"""Behavior of the prose-only em-dash policy, through the real extraction path."""
import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('voice_gate_dash_test', ROOT / '__init__.py', submodule_search_locations=[str(ROOT)])
gate = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = gate
spec.loader.exec_module(gate)
POLICY = {'preferences': {'no_em_dash': True}}


class EmDashPolicy(unittest.TestCase):
    def test_formatting_and_prose_are_distinct(self):
        cases = {
            '- Status — Ready\n- **Owner** — Apostol\n': 0,
            '| Item | Value |\n| --- | --- |\n| Owner | — |\n': 0,
            'The request failed — retry it.': 1,
            '- The server is ready — retry it.': 1,
            '- Status — The request failed — retry it.': 1,
            '| Item | Value |\n| --- | --- |\n| Status | Failed — retry it. |': 0,
            'Item | Value\n--- | ---\nStatus | Failed — retry it.\n': 0,
            '| Status — Failed |\n': 1,
            '| Item | Value |\n| Status | Failed — retry it. |\n': 1,
            'Use `left — right` as the example.': 0,
            '```text\nThe request failed — retry it.\n```\n': 0,
        }
        with tempfile.TemporaryDirectory() as tmp:
            for text, count in cases.items():
                with self.subTest(text=text):
                    file = Path(tmp) / 'README.md'
                    file.write_text(text, encoding='utf-8')
                    result = gate.rules.lint(gate.extract.read(file) or '', POLICY)
                    self.assertEqual(result['tells']['em_dashes']['count'], count)
                    found = gate.rules.gate_findings(result, POLICY, str(file))
                    self.assertEqual(any('em dash' in item for item in found), count > 0)

    def test_pipe_less_table_rows_are_protected(self):
        before = 'Item | Value\n--- | ---\nStatus | Failed — retry it.\n'
        after = before.replace(' — ', '; ')
        self.assertIn('tables', gate.editorial.preservation(before, after)['errors'])

    def test_table_cells_do_not_block_review(self):
        before = '| Item | Value |\n| --- | --- |\n| Status | Failed — retry it. |\n'
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'REPORT.md'
            path.write_text(before, encoding='utf-8')
            result = gate.rules.lint(gate.extract.read(path) or '', POLICY, str(path))
            self.assertEqual(result['tells']['em_dashes']['count'], 0)
            self.assertEqual(gate.rules.gate_findings(result, POLICY, str(path)), [])
        # The preservation guard stays intact. The scan must stop forcing an edit.
        after = before.replace(' — ', '; ')
        self.assertIn('tables', gate.editorial.preservation(before, after)['errors'])
        prose = 'The request failed — retry it.\n'
        self.assertEqual(gate.rules.lint(prose, POLICY)['tells']['em_dashes']['count'], 1)

    def test_heading_dashes_do_not_block_review(self):
        before = (
            '# plata — economía personal — de Matías\n\n'
            'Some plain prose that clears the word floor with no other tell.\n'
        )
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'REPORT.md'
            path.write_text(before, encoding='utf-8')
            result = gate.rules.lint(gate.extract.read(path) or '', POLICY, str(path))
            self.assertEqual(result['tells']['em_dashes']['count'], 0)
            self.assertEqual(gate.rules.gate_findings(result, POLICY, str(path)), [])
        # The preservation guard stays intact; the scan must stop forcing an edit.
        after = before.replace(' — ', ': ')
        self.assertIn('headings', gate.editorial.preservation(before, after)['errors'])
        prose = 'The request failed — retry it.\n'
        self.assertEqual(gate.rules.lint(prose, POLICY)['tells']['em_dashes']['count'], 1)

    def test_headings_with_inline_code_do_not_leak_dashes(self):
        before = (
            '# Python plugin SDK (beta) — `hermes_sdk`\n\n'
            'Some plain prose that clears the word floor with no other tell.\n'
        )
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'REPORT.md'
            path.write_text(before, encoding='utf-8')
            result = gate.rules.lint(gate.extract.read(path) or '', POLICY, str(path))
            self.assertEqual(result['tells']['em_dashes']['count'], 0)
            self.assertEqual(gate.rules.gate_findings(result, POLICY, str(path)), [])
        after = before.replace(' — ', ': ')
        self.assertIn('headings', gate.editorial.preservation(before, after)['errors'])

    def test_table_cells_with_inline_code_do_not_leak_dashes(self):
        before = '| Item | Value |\n| --- | --- |\n| Status | Failed — use `retry` now. |\n'
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'REPORT.md'
            path.write_text(before, encoding='utf-8')
            result = gate.rules.lint(gate.extract.read(path) or '', POLICY, str(path))
            self.assertEqual(result['tells']['em_dashes']['count'], 0)
            self.assertEqual(gate.rules.gate_findings(result, POLICY, str(path)), [])
        after = before.replace(' — ', '; ')
        self.assertIn('tables', gate.editorial.preservation(before, after)['errors'])

    def test_explicit_policy_survives_register_relaxation(self):
        for context in ('docs', 'technical-blog', 'casual', 'linkedin'):
            profile = {**POLICY, 'context': context}
            result = gate.rules.lint('The request failed — retry it.', profile)
            self.assertTrue(gate.rules.gate_findings(result, profile))


if __name__ == '__main__':
    unittest.main()
