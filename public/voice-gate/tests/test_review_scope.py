"""Scope checks for the optional contextual model-review payload."""
import importlib.util
import json
import sys
import unittest
import uuid
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    'voice_gate_scope_test', ROOT / '__init__.py',
    submodule_search_locations=[str(ROOT)],
)
gate = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = gate
spec.loader.exec_module(gate)


class ReviewScope(unittest.TestCase):
    def setUp(self):
        gate.model_review._CACHE.clear()
        self.captured = {}

        def complete(**kwargs):
            self.captured.update(kwargs)
            return SimpleNamespace(parsed={'assessment': 'No material issue.', 'issues': []})

        self.ctx = SimpleNamespace(llm=SimpleNamespace(complete_structured=complete))

    def payload(self):
        block = self.captured['input'][0]
        return json.loads(block['text'])

    def test_fully_excluded_documents_are_not_sent(self):
        token = uuid.uuid4().hex
        path = f'/private/review/{token}.md'
        text = f'Excluded {token}. The meeting ended without a recorded decision.'
        result = gate.model_review.analyze(
            self.ctx, {path: text}, {}, False, {path: list(range(1, 111))}
        )
        self.assertFalse(result['ok'])
        self.assertIn(path, result['not_reviewed'])
        self.assertFalse(self.captured, 'a fully excluded document must not reach the provider')

    def test_profile_is_reduced_and_document_ids_are_opaque(self):
        token = uuid.uuid4().hex
        path = f'/private/review/{token}.md'
        text = f'Visible {token}. The meeting ended without a recorded decision.'
        profile = {
            'name': 'private-profile',
            'context': 'docs',
            'preferences': {'no_em_dash': True},
            'exceptions': 'quotes: *.md',
            'candidates': {'openers': ['a private phrase']},
            'measured': {'words': 1000},
        }
        result = gate.model_review.analyze(self.ctx, {path: text}, profile)
        self.assertTrue(result['ok'], result.get('error'))
        payload = self.payload()
        self.assertNotIn(path, payload['documents'])
        self.assertEqual(list(payload['documents'].keys()), ['doc-1'])
        self.assertEqual(payload['documents']['doc-1'], text)
        self.assertNotIn('candidates', payload['profile'])
        self.assertNotIn('measured', payload['profile'])
        self.assertNotIn('private-profile', json.dumps(payload, ensure_ascii=False))
        self.assertEqual(payload['profile']['context'], 'docs')
        self.assertEqual(payload['profile']['preferences'], {'no_em_dash': True})
        self.assertNotIn('references', payload)

    def test_returned_issue_path_is_mapped_back(self):
        token = uuid.uuid4().hex
        path = f'/private/review/{token}.md'
        text = f'Attribution {token}. The decision emerged after the meeting.'
        def complete(**kwargs):
            self.captured.update(kwargs)
            return SimpleNamespace(parsed={'assessment': 'One finding.', 'issues': [{
                'path': 'doc-1', 'pattern_id': 74, 'quote': 'The decision emerged',
                'explanation': 'The decision has no recorded owner.',
                'repair': 'Name the accountable actor.',
                'severity': 'P2',
            }]})
        self.ctx = SimpleNamespace(llm=SimpleNamespace(complete_structured=complete))
        result = gate.model_review.analyze(self.ctx, {path: text}, {})
        self.assertTrue(result['ok'], result.get('error'))
        self.assertEqual(len(result['issues']), 1)
        self.assertEqual(result['issues'][0]['path'], path)


if __name__ == '__main__':
    unittest.main(verbosity=2)
