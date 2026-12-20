"""Profile type validation and bounded, atomic learning."""
import importlib.util
import json
import sys
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    'vg_profile_safety_test', ROOT / '__init__.py', submodule_search_locations=[str(ROOT)]
)
gate = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = gate
spec.loader.exec_module(gate)


class Context:
    def __init__(self, **config):
        self.config = config

    def get_config(self, key, default=None):
        return self.config.get(key, default)


class ProfileLearningSafetyTest(unittest.TestCase):
    def setUp(self):
        self.ctx = Context(mode='improve', min_words=0, vale_mode='off')
        gate._CTX = self.ctx
        gate._root_settings = lambda: {}
        gate._current_profile = lambda: 'default'
        gate._TURN_RECORDS.clear()
        gate._REVIEWED.clear()
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)

    def test_non_string_context_is_reported_not_raised(self):
        profile = {'name': 'list-context', 'context': ['docs']}
        issues = gate.profiles.validate(profile)
        self.assertTrue(any('context' in issue for issue in issues), issues)
        # Merging and linting a malformed mapping must stay safe too.
        merged = gate.rules.merge(profile)
        self.assertIn('context', merged)
        self.assertEqual(gate.rules.lint('A plain sentence.', profile)['context'], '')

    def test_malformed_profile_file_does_not_abort_the_gate(self):
        path = Path(self.tmp.name) / 'bad.json'
        path.write_text(json.dumps({
            'name': 'bad', 'context': ['docs'], 'rules': ['not-a-mapping'],
            'thresholds': ['nope'], 'preferences': ['nope'],
        }), encoding='utf-8')
        loaded, where, issues = gate.profiles.load(str(path))
        self.assertTrue(issues)
        self.assertEqual(loaded.get('context'), ['docs'])
        self.ctx.config['profile'] = str(path)
        previous_edition = gate.PERSONAL_EDITION
        gate.PERSONAL_EDITION = True
        self.addCleanup(lambda: setattr(gate, 'PERSONAL_EDITION', previous_edition))
        changed = Path(self.tmp.name) / 'doc.md'
        changed.write_text('Great question. The release adds a settings page.\n', encoding='utf-8')
        outcome = gate._on_pre_verify(
            attempt=0, session_id='bad-profile-' + uuid.uuid4().hex,
            changed_paths=[str(changed)])
        self.assertIsNotNone(outcome)
        self.assertIn('invalid', outcome.get('message', '').lower())

    def test_learning_bounds_aggregate_bytes(self):
        root = Path(self.tmp.name) / 'corpus'
        root.mkdir()
        body = 'A complete sample sentence for the corpus. ' * 10000  # ~440 KB
        for index in range(30):
            (root / f'sample-{index}.md').write_text(body, encoding='utf-8')
        samples = gate._collect([str(root)], '')
        total = sum(len(sample.encode('utf-8')) for sample in samples)
        limit = getattr(gate, '_MAX_LEARN_BYTES', gate._MAX_SAMPLE_BYTES)
        self.assertLessEqual(total, limit, f'{total} bytes exceeded the learning budget')
        self.assertLessEqual(len(samples), gate._MAX_SAMPLES)

    def test_learning_bounds_traversal(self):
        root = Path(self.tmp.name) / 'many'
        root.mkdir()
        for index in range(1500):
            (root / f'empty-{index}.md').write_text('', encoding='utf-8')
        calls = []
        original = gate._read_sample
        def spy(path, *args, **kwargs):
            calls.append(path)
            return original(path, *args, **kwargs)
        with patch.object(gate, '_read_sample', side_effect=spy):
            gate._collect([str(root)], '')
        limit = getattr(gate, '_MAX_LEARN_FILES', 1000)
        self.assertLessEqual(len(calls), limit, 'learning traversal was not bounded')

    def test_learning_draft_is_created_atomically_and_exclusively(self):
        home = Path(self.tmp.name) / 'home'
        home.mkdir()
        saved_home = gate.profiles.hermes_home
        gate.profiles.hermes_home = lambda: home
        self.addCleanup(lambda: setattr(gate.profiles, 'hermes_home', saved_home))
        result = gate._tool_learn({'name': 'draft-ok', 'text': 'A complete source sentence.', 'save': True})
        self.assertTrue(result['ok'], result)
        target = Path(result['saved'])
        self.assertEqual(target.suffix, '.json')
        self.assertTrue(target.is_file())
        self.assertEqual(json.loads(target.read_text(encoding='utf-8'))['name'], 'draft-ok')
        leftovers = [p.name for p in target.parent.iterdir() if p != target]
        self.assertEqual(leftovers, [], f'temporary files left behind: {leftovers}')

        # Simulate a race: the pre-check sees nothing, but another writer has
        # already created the destination. The save must still refuse to clobber it.
        existing = target.read_text(encoding='utf-8')
        real_exists = Path.exists
        with patch.object(Path, 'exists', lambda self: False if self == target else real_exists(self)):
            second = gate._tool_learn({'name': 'draft-ok', 'text': 'Different text.', 'save': True})
        self.assertFalse(second['ok'], second)
        self.assertEqual(target.read_text(encoding='utf-8'), existing)


if __name__ == '__main__':
    unittest.main(verbosity=2)
