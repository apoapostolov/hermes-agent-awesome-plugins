"""Review baselines and attestations are scoped to one turn and profile."""
import importlib.util
import sys
import tempfile
import unittest
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    'vg_turn_scope_test', ROOT / '__init__.py', submodule_search_locations=[str(ROOT)]
)
gate = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = gate
spec.loader.exec_module(gate)


class Context:
    def __init__(self, **config):
        self.config = config

    def get_config(self, key, default=None):
        return self.config.get(key, default)


class TurnScopeTest(unittest.TestCase):
    def setUp(self):
        self.ctx = Context(mode='improve', min_words=0, vale_mode='off')
        gate._CTX = self.ctx
        gate._root_settings = lambda: {}
        gate._current_profile = lambda: 'default'
        gate._TURN_RECORDS.clear()
        gate._REVIEWED.clear()
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)

    def file(self, text):
        path = Path(self.tmp.name) / 'notes.md'
        path.write_text(text, encoding='utf-8')
        return path

    def test_recorded_assessment_does_not_suppress_a_later_turn(self):
        path = self.file('Great question.\n')
        session = 'turn-scope-' + uuid.uuid4().hex
        first = gate._on_pre_verify(attempt=0, session_id=session, changed_paths=[str(path)])
        self.assertIsNotNone(first)
        recorded = gate._tool_review({
            'action': 'record', 'paths': [str(path)],
            'assessment': 'Reviewed the sentence; no edit is justified.',
        })
        self.assertTrue(recorded['ok'], recorded)
        # A retry in the same turn is still covered by the recorded assessment.
        self.assertIsNone(gate._on_pre_verify(attempt=1, session_id=session, changed_paths=[str(path)]))
        # A later turn in the same session must review the file again.
        later = gate._on_pre_verify(attempt=0, session_id=session, changed_paths=[str(path)])
        self.assertIsNotNone(later, 'a later turn reused the previous turn assessment')

    def test_assessment_is_scoped_to_the_profile_and_session(self):
        path = self.file('Great question.\n')
        session = 'profile-scope-' + uuid.uuid4().hex
        self.assertIsNotNone(gate._on_pre_verify(
            attempt=0, session_id=session, changed_paths=[str(path)]))
        recorded = gate._tool_review({
            'action': 'record', 'paths': [str(path)],
            'assessment': 'Reviewed the sentence; no edit is justified.',
        })
        self.assertTrue(recorded['ok'], recorded)
        gate._current_profile = lambda: 'herald'
        self.assertIsNotNone(gate._on_pre_verify(
            attempt=1, session_id=session, changed_paths=[str(path)]),
            'another bot profile reused the attestation')
        gate._current_profile = lambda: 'default'
        # Same turn, but a different session is a fresh review scope.
        self.assertIsNotNone(gate._on_pre_verify(
            attempt=1, session_id=session + '-other', changed_paths=[str(path)]),
            'another session reused the attestation')

    def test_preservation_warning_surfaces_without_lint_findings(self):
        path = self.file('The release has 5 rows and works.\n')
        session = 'preserve-warning-' + uuid.uuid4().hex
        self.assertIsNone(gate._on_pre_verify(
            attempt=0, session_id=session, changed_paths=[str(path)]))
        path.write_text('The release has six rows and works.\n', encoding='utf-8')
        result = gate._on_pre_verify(attempt=1, session_id=session, changed_paths=[str(path)])
        self.assertIsNotNone(result, 'a preservation-only outcome was dropped')
        message = result.get('message', '')
        self.assertIn('uantit', message)
        self.assertIn('notes.md', message)


if __name__ == '__main__':
    unittest.main(verbosity=2)
