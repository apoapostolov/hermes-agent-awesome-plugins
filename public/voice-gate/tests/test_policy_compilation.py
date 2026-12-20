"""One compiled per-file policy governs mechanical, model and Vale findings."""
import importlib.util
import sys
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    'vg_policy_test', ROOT / '__init__.py', submodule_search_locations=[str(ROOT)]
)
gate = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = gate
spec.loader.exec_module(gate)


class Context:
    def __init__(self, **config):
        self.config = config

    def get_config(self, key, default=None):
        return self.config.get(key, default)


class PolicyCompilationTest(unittest.TestCase):
    def setUp(self):
        self.ctx = Context(mode='improve', min_words=0, vale_mode='off')
        gate._CTX = self.ctx
        gate._root_settings = lambda: {}
        gate._current_profile = lambda: 'default'
        gate._TURN_RECORDS.clear()
        gate._REVIEWED.clear()
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)

    def file(self, name, text):
        path = Path(self.tmp.name) / name
        path.write_text(text, encoding='utf-8')
        return path

    def test_numbered_exception_suppresses_the_mechanical_family(self):
        profile = {
            'name': 'numbered', 'context': 'blog',
            'preferences': {'no_em_dash': True},
            'exceptions': {'pattern_7': ['*.md']},
        }
        text = 'The request failed — retry it. ' * 3
        result = gate.rules.lint(text, profile)
        self.assertFalse(any(item.get('rule') == 'em_dashes'
                             for item in gate.rules.gate_findings(result, profile, 'notes.md', structured=True)))
        self.assertTrue(any(item.get('rule') == 'em_dashes'
                            for item in gate.rules.gate_findings(result, profile, 'notes.txt', structured=True)))

    def test_numbered_exception_suppresses_vale_without_family_spelling(self):
        path = self.file('notes.txt', 'Robust robust robust.\n')
        self.ctx.config.update({
            'vale_mode': 'advisory', 'vale_min_alerts': 1,
            'exceptions': 'pattern_5: *.txt', 'tell_tier1a': False,
        })
        report = {'ok': True, 'report': {str(path.resolve()): [
            {'Check': 'VoiceGate.Marketing', 'Severity': 'warning', 'Match': 'robust', 'Line': 1},
            {'Check': 'VoiceGate.Marketing', 'Severity': 'warning', 'Match': 'robust', 'Line': 1},
            {'Check': 'VoiceGate.Marketing', 'Severity': 'warning', 'Match': 'robust', 'Line': 1},
        ]}}
        with patch.object(gate.vale, 'resolve_binary', return_value='vale'), \
                patch.object(gate.vale, 'run', return_value=report):
            outcome = gate._on_pre_verify(
                attempt=0, session_id='vale-pattern-' + uuid.uuid4().hex,
                changed_paths=[str(path)])
        self.assertIsNone(outcome, 'numbered exception did not suppress the Vale family')

    def test_family_switch_and_numbered_exception_compile_model_exclusions(self):
        path = self.file('notes.md', 'Perhaps this is arguably fine, and Maybe it is somewhat unclear.\n')
        self.ctx.config.update({'tell_hedges': False, 'model_review': True})
        captured = {}
        with patch.object(gate.model_review, 'analyze',
                          side_effect=lambda ctx, docs, data, owned, exclusions: (
                              captured.update({'exclusions': exclusions}) or {'ok': True, 'issues': []})):
            result = gate._tool_review({'action': 'analyze', 'paths': [str(path)]})
        self.assertTrue(result['ok'], result)
        excluded = captured['exclusions'][str(path.resolve())]
        self.assertIn(12, excluded, 'disabled hedges family did not exclude its catalog pattern')
        self.assertEqual(excluded, sorted(set(excluded)))

    def test_invalid_thresholds_are_validated_once_and_zero_is_explicit(self):
        bad = {'name': 'bad', 'thresholds': {
            'hedges': 'NaN', 'conclusion_signposts': -1, 'em_dashes': 'not-a-number',
        }}
        result = gate.rules.lint('The release adds a settings page.', bad)
        self.assertEqual(gate.rules.gate_findings(result, bad, 'notes.md'), [])
        merged = gate.rules.merge(bad)
        self.assertEqual(merged['thresholds']['em_dashes'], gate.rules.BASE_THRESHOLDS['em_dashes'])
        self.assertEqual(merged['thresholds']['conclusion_signposts'],
                         gate.rules.BASE_THRESHOLDS['conclusion_signposts'])

        zero = {'name': 'zero', 'thresholds': {
            'em_dashes': 0, 'conclusion_signposts': 0, 'negation_triads': 0,
            'bold_pseudo_headings': 0, 'bold_lead_bullets': 0, 'rule_of_three': 0,
            'buzzwords_floor': 0, 'hedges': 0,
        }}
        clean = gate.rules.lint('The release adds a settings page and fixes the blank row on load.', zero)
        self.assertEqual(gate.rules.gate_findings(clean, zero, 'notes.md'), [],
                         'zero thresholds emitted phantom findings for absent occurrences')
        one = gate.rules.lint('In conclusion, the release adds a settings page.', zero)
        self.assertTrue(any(item.get('rule') == 'conclusion_signposts'
                            for item in gate.rules.gate_findings(one, zero, 'notes.md', structured=True)),
                        'zero threshold should fire on the first occurrence')

    def test_vale_mapping_covers_the_generated_style_files(self):
        styles = sorted(path.stem for path in (ROOT / 'styles' / 'VoiceGate').glob('*.yml'))
        self.assertEqual(sorted(gate.coverage.VALE_RULES), styles)


if __name__ == '__main__':
    unittest.main(verbosity=2)
