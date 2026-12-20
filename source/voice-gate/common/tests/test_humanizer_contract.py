"""Regression checks for the humanizer comparison and gate's editorial contract."""
import importlib.util
import json
import os
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('vg_contract_test', ROOT / '__init__.py', submodule_search_locations=[str(ROOT)])
gate = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = gate
spec.loader.exec_module(gate)


class Context:
    def __init__(self, **config): self.config = config
    def get_config(self, key, default=None): return self.config.get(key, default)


class HumanizerContract(unittest.TestCase):
    def setUp(self):
        self.ctx = Context(mode='improve', min_words=0, vale_mode='off')
        gate._CTX = self.ctx
        gate._root_settings = lambda: {}
        gate._current_profile = lambda: 'default'
        gate._TURN_RECORDS.clear()
        gate._REVIEWED.clear()

    def issues(self, text, profile=None, path=None):
        return gate.rules.gate_findings(gate.rules.lint(text, profile, path), profile, path, structured=True)

    def test_word_boundaries_and_overlap(self):
        profile = {'rules': {'banned_words': ['begin', 'begins']}}
        self.assertEqual(gate.rules.lint('The beginning is documented.', profile)['tells']['banned_words']['count'], 0)
        self.assertEqual(gate.rules.lint('The job begins here.', profile)['tells']['banned_words']['count'], 1)

    def test_catalog_exposes_every_rule_with_carveouts(self):
        plan = gate._tool_review({'action': 'plan'})
        self.assertEqual({item['id'] for item in plan['patterns']}, set(range(1, 111)))
        full = gate._tool_review({'action': 'plan', 'pattern_ids': [74, 96, 97, 110]})
        self.assertTrue(all('Carve-outs' in item['guidance'] or 'Judgment-only' in item['guidance'] for item in full['patterns']))

    def test_protected_examples_are_not_rewritten_as_prose(self):
        text = '---\nname: delve tapestry robust\n---\n\n> Great question.\n\n"As an AI, delve tapestry."\n\n~~~text\n```\nAs an AI, I cannot browse.\n~~~\n'
        self.assertEqual(self.issues(text), [])

    def test_format_extractors_do_not_leak_code(self):
        for suffix, source in [('.adoc', '[source,text]\n----\nAs an AI, delve tapestry.\n----\n'), ('.org', '#+BEGIN_SRC text\nAs an AI, delve tapestry.\n#+END_SRC\n')]:
            self.assertEqual(self.issues(gate.extract.prose_lines(gate.extract.to_prose(source, suffix))), [])

    def test_tier2_cluster_is_paragraph_local(self):
        together = gate.rules.lint('We foster change and bolster adoption.')['tells']['tier2']
        apart = gate.rules.lint('We foster change.\n\nWe bolster adoption.')['tells']['tier2']
        self.assertGreaterEqual(together['count'], 2)
        self.assertEqual(apart['count'], 0)
        self.assertEqual(len(gate.rules.paragraphs(gate.extract.prose_lines('A complete paragraph.\n\nAnother complete paragraph.'))), 2)

    def test_tier3_uses_one_word_density(self):
        mixed = gate.rules.lint('Effective dynamic scalable compelling sophisticated.')['tells']['tier3']
        repeated = gate.rules.lint('Effective effective effective.')['tells']['tier3']
        self.assertEqual(mixed['count'], 0)
        self.assertEqual(repeated['count'], 3)

    def test_clarity_is_separate_from_markers(self):
        hits = self.issues('We utilize a tool to delve into the topic.')
        self.assertTrue({'tier1a', 'tier1b'} <= {item['rule'] for item in hits})
        self.assertTrue(all(item['requires_review'] for item in hits))

    def test_literal_technical_carveouts(self):
        self.assertFalse(any(item['rule'] == 'load_bearing_metaphor' for item in self.issues('The load-bearing wall supports the roof.')))
        self.assertTrue(any(item['rule'] == 'load_bearing_metaphor' for item in self.issues('It is a load-bearing assumption.')))
        self.assertFalse(any(item['rule'] == 'template_phrases' for item in self.issues('A first step towards the full API. A small step towards a lower bill.')))
        self.assertFalse(any(item['rule'] == 'unnecessary_hyphenation' for item in self.issues('The real-time analytics use high-quality data.')))

    def test_new_mechanical_families_and_positions(self):
        text = 'The release notes say citeturn0search0.\nWe changed the code-base in real-time.\n'
        hits = self.issues(text)
        self.assertTrue({'citation_residue', 'unnecessary_hyphenation'} <= {item['rule'] for item in hits})
        self.assertTrue(all(item['positions'] for item in hits))
        self.assertFalse(any(item['rule'] == 'tool_fingerprints' for item in self.issues('Read https://example.org/?page=2&v=4.')))

    def test_profile_validation_rejects_poisoned_thresholds(self):
        self.assertTrue(gate.profiles.validate({'name': 'bad', 'thresholds': {'hedges': 'NaN'}}))
        self.assertTrue(gate.profiles.validate({'name': 'bad', 'preferences': 'wrong'}))
        self.assertEqual(gate.profiles.validate({'name': 'ok', 'context': 'docs', 'rules': {'hedges': []}, 'thresholds': {'min_words': 0}}), [])
        draft = gate.profiles.draft(['A complete source sentence.'])
        self.assertEqual(gate.profiles.validate(draft), [])
        self.assertEqual(draft['preferences'], {})
        self.assertEqual(gate._min_words({'thresholds': {'min_words': 0}}), 0)

    def test_directory_exceptions_work_on_absolute_paths(self):
        self.assertTrue(gate.rules.suppressed({'exceptions': {'all': 'docs/**'}}, 'C:/repo/docs/page.md'))

    def test_review_loop_is_bounded_and_preserves_code(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / 'notes.md'
            file.write_text('Great question.\n\n```python\nprint(1)\n```\n')
            self.assertIsNotNone(gate._on_pre_verify(attempt=0, session_id='test', changed_paths=[str(file)]))
            self.assertIsNone(gate._on_pre_verify(attempt=2, session_id='test', changed_paths=[str(file)]))
            file.write_text('The job finished.\n\n```python\nprint(2)\n```\n')
            result = gate._tool_review({'action': 'record', 'paths': [str(file)], 'assessment': 'Reviewed meaning, voice, structure, and delivery.'})
            self.assertFalse(result['ok'])
            self.assertIn('fenced_code', result['preservation']['errors'])

    def test_noop_review_is_tied_to_contents(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / 'notes.md'
            file.write_text('The job finished successfully and returned the expected value.\n')
            gate._on_pre_verify(attempt=0, session_id='review', changed_paths=[str(file)])
            result = gate._tool_review({'action': 'record', 'paths': [str(file)], 'assessment': 'No edit is justified; the operation, result and scope are already clear.'})
            self.assertTrue(result['ok'])
            self.assertIsNone(gate._on_pre_verify(attempt=1, session_id='review', changed_paths=[str(file)]))
            file.write_text('As an AI, I cannot browse.\n')
            self.assertIsNotNone(gate._on_pre_verify(attempt=1, session_id='review', changed_paths=[str(file)]))

    def test_wrapped_quotes_survive_rewrap_and_reorder(self):
        before = (
            'He closes with a blessing, then often a short blessing ("May God bless you in this\n'
            'season of Thanksgiving"). He does not close by restating the piece.\n\n'
            'The phrases he would never use are "A meal runs". "No special appeal". "It\'s a fair\n'
            'question". Those are listed here.\n'
        )
        after = (
            'He closes with a blessing, then often a short blessing ("May God bless you in this season of Thanksgiving").\n'
            'He does not close by restating the piece.\n\n'
            '- "A meal runs".\n- "No special appeal".\n- "It\'s a fair question".\n'
            'Those are listed here.\n'
        )
        result = gate.editorial.preservation(before, after)
        self.assertTrue(result['ok'], result)
        sig = gate.editorial.compare_signatures(gate.editorial.signature(before), gate.editorial.signature(after))
        self.assertTrue(sig['ok'], sig)
        deleted = before.replace('"A meal runs". ', '', 1)
        broken = gate.editorial.preservation(before, deleted)
        self.assertFalse(broken['ok'])
        self.assertIn('quotes', broken['errors'])

    def test_quiet_mode_scopes_files_and_keeps_document_text_out_of_the_nudge(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'Sermon').mkdir()
            (root / 'Daily').mkdir()
            sermon = root / 'Sermon' / 'note.md'
            daily = root / 'Daily' / 'note.md'
            for path in (sermon, daily):
                path.write_text("Great question. In today's fast-paced world we delve into the tapestry.\n", encoding='utf-8')
            self.ctx.config.update({'quiet': True, 'only_paths': 'Sermon/**', 'min_words': 5})
            self.assertTrue(gate._in_scope(sermon))
            self.assertFalse(gate._in_scope(daily))
            self.assertIsNone(gate._on_pre_verify(attempt=0, session_id='q0', changed_paths=[str(daily)]))
            out = gate._on_pre_verify(attempt=0, session_id='q1', changed_paths=[str(sermon)])
            message = (out or {}).get('message', '')
            self.assertIn('voice-gate quiet', message)
            self.assertIn('Do not mention this check', message)
            self.assertNotIn('tapestry', message)
            self.assertNotIn('pivotal', message)

    def test_silent_turn_is_never_reviewed(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / 'notes.md'
            file.write_text('Great question.\n', encoding='utf-8')
            self.assertIsNone(gate._on_pre_verify(
                attempt=0, session_id='silent', changed_paths=[str(file)], final_response='[SILENT]'))
            self.assertIsNotNone(gate._on_pre_verify(
                attempt=0, session_id='report', changed_paths=[str(file)], final_response='Report body.'))

    # @if personal
    def test_unattended_run_logs_instead_of_nudging(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / 'notes.md'
            file.write_text('Great question.\n', encoding='utf-8')
            with patch.dict(os.environ, {'HERMES_CRON_SESSION': '1'}):
                self.assertTrue(gate._unattended_session())
                with self.assertLogs(gate.log, level='WARNING') as captured:
                    self.assertIsNone(gate._on_pre_verify(
                        attempt=0, session_id='cron', changed_paths=[str(file)], final_response='Report body.'))
                logged = '\n'.join(captured.output)
                self.assertIn('assistant_residue', logged)
                self.assertNotIn('Great question', logged)
            with patch.dict(os.environ, {'HERMES_CRON_SESSION': '', 'HERMES_KANBAN_TASK': '',
                                         'HERMES_SESSION_PLATFORM': '', 'HERMES_PLATFORM': ''}):
                self.assertFalse(gate._unattended_session())
                self.assertIsNotNone(gate._on_pre_verify(
                    attempt=0, session_id='interactive', changed_paths=[str(file)], final_response='Report body.'))

    def test_current_cron_execution_marks_an_unattended_run(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / 'notes.md'
            file.write_text('Great question.\n', encoding='utf-8')
            self.ctx.current_cron_execution = lambda: SimpleNamespace(job_id='job-1')
            clean_env = {'HERMES_CRON_SESSION': '', 'HERMES_KANBAN_TASK': '',
                         'HERMES_SESSION_PLATFORM': '', 'HERMES_PLATFORM': ''}
            with patch.dict(os.environ, clean_env):
                self.assertTrue(gate._unattended_session())
                with self.assertLogs(gate.log, level='WARNING') as captured:
                    self.assertIsNone(gate._on_pre_verify(
                        attempt=0, session_id='real-cron', changed_paths=[str(file)], final_response='Report body.'))
                self.assertIn('assistant_residue', '\n'.join(captured.output))
            del self.ctx.current_cron_execution

    def test_cron_context_failure_falls_back_safely(self):
        def broken():
            raise RuntimeError('host mismatch')
        self.ctx.current_cron_execution = broken
        with patch.dict(os.environ, {'HERMES_CRON_SESSION': '1'}):
            self.assertTrue(gate._unattended_session())
        with patch.dict(os.environ, {'HERMES_CRON_SESSION': '', 'HERMES_KANBAN_TASK': '',
                                     'HERMES_SESSION_PLATFORM': '', 'HERMES_PLATFORM': ''}):
            self.assertFalse(gate._unattended_session())
        del self.ctx.current_cron_execution

    def test_unattended_mode_rejects_unknown_values(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / 'notes.md'
            file.write_text('Great question.\n', encoding='utf-8')
            self.ctx.config['unattended_mode'] = 'revieww'
            with patch.dict(os.environ, {'HERMES_CRON_SESSION': '1'}):
                with self.assertLogs(gate.log, level='WARNING') as captured:
                    self.assertIsNone(gate._on_pre_verify(
                        attempt=0, session_id='cron-typo', changed_paths=[str(file)], final_response='Report body.'))
                self.assertIn("unattended_mode 'revieww' is not log or review", '\n'.join(captured.output))

    def test_unattended_summary_includes_vale_alerts(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / 'notes.md'
            file.write_text('The job finished successfully and returned the expected value.\n', encoding='utf-8')
            advisory = 'Vale reports 1 alert(s) in 1 file(s) (Marketing 1); at notes.md:4.'
            with patch.dict(os.environ, {'HERMES_CRON_SESSION': '1'}), \
                 patch.object(gate, '_vale_advisory', return_value=advisory) as vale_mock:
                with self.assertLogs(gate.log, level='WARNING') as captured:
                    self.assertIsNone(gate._on_pre_verify(
                        attempt=0, session_id='cron-vale', changed_paths=[str(file)], final_response='Report body.'))
            logged = '\n'.join(captured.output)
            self.assertIn('Vale reports 1 alert(s)', logged)
            self.assertNotIn('(none)', logged)
            self.assertTrue(vale_mock.call_args.kwargs.get('quiet'))
    # @endif

    def test_only_paths_rows_are_read_verbatim(self):
        self.ctx.config['only_paths'] = '"Quoted Plan.md"\n  Indented Note.md\n\n   \n'
        self.assertEqual(gate._only_paths(), ['"Quoted Plan.md"', '  Indented Note.md'])
        self.assertTrue(gate._in_scope(Path('/tmp/"Quoted Plan.md"'), gate._only_paths()))

    def test_quiet_mode_hides_model_and_vale_text(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / 'notes.md'
            file.write_text('The job finished successfully and returned the expected value.\n', encoding='utf-8')
            self.ctx.config.update({'quiet': True, 'only_paths': 'notes.md', 'model_review': True, 'min_words': 0})
            contextual = {'ok': True, 'issues': [{'path': str(file), 'pattern_id': 42, 'quote': 'SECRET QUOTE',
                                                  'explanation': 'SECRET EXPLANATION', 'repair': 'SECRET REPAIR',
                                                  'severity': 'P1'}]}
            with patch.object(gate.model_review, 'analyze', return_value=contextual):
                out = gate._on_pre_verify(attempt=0, session_id='quiet-model', changed_paths=[str(file)])
            message = (out or {}).get('message', '')
            self.assertIn('voice-gate quiet', message)
            self.assertIn('humanizer 42', message)
            self.assertNotIn('SECRET', message)

        self.ctx.config.update({'vale_mode': 'advisory', 'vale_min_alerts': 1})
        fake = {'ok': True, 'report': {'/tmp/notes.md': [{'Check': 'VoiceGate.Marketing', 'Severity': 'warning',
                                                           'Line': 7, 'Match': 'SECRETWORD'}]}}
        with patch.object(gate.vale, 'resolve_binary', return_value='vale'), \
             patch.object(gate.vale, 'run', return_value=fake):
            quiet = gate._vale_advisory([Path('/tmp/notes.md')], None, quiet=True)
            detailed = gate._vale_advisory([Path('/tmp/notes.md')], None)
        self.assertIn('Marketing 1', quiet)
        self.assertIn('notes.md:7', quiet)
        self.assertNotIn('SECRETWORD', quiet)
        self.assertIn('SECRETWORD', detailed)

    def test_profile_name_cannot_escape_destination(self):
        self.assertFalse(gate._tool_learn({'name': '../escape', 'text': 'A source sentence.', 'save': True})['ok'])

    def test_program_paths_request_the_declared_approval(self):
        with patch.object(gate.vale, 'trusted_binary', return_value='C:/tools/vale.exe'):
            self.assertIsNone(gate._on_pre_tool_call(tool_name='voice_gate_vale', args={'action': 'status'}))
            for action in ('check', 'install'):
                result = gate._on_pre_tool_call(tool_name='voice_gate_vale', args={'action': action, 'paths': ['README.md']})
                self.assertEqual(result['action'], 'approve')
                self.assertIn('vale', result['message'].lower())
            self.assertIsNone(gate._on_pre_tool_call(tool_name='someone_elses_tool', args={'action': 'install'}))

    def test_vale_cannot_bypass_exceptions_or_family_switches(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / 'notes.txt'
            file.write_text('Robust robust robust.')
            report = {'ok': True, 'report': {str(file.resolve()): [{'Check': 'VoiceGate.Marketing', 'Severity': 'warning', 'Match': 'robust', 'Line': 1}] * 3}}
            self.ctx.config.update({'vale_mode': 'advisory', 'exceptions': 'all: *.txt'})
            with patch.object(gate.vale, 'resolve_binary', return_value='vale'), patch.object(gate.vale, 'run', return_value=report):
                self.assertIsNone(gate._on_pre_verify(attempt=0, changed_paths=[str(file)]))
                self.ctx.config.update({'exceptions': '', 'tell_marketing_adjectives': False, 'tell_tier1a': False})
                result = gate._on_pre_verify(attempt=0, changed_paths=[str(file)])
                self.assertNotIn('Vale reports', (result or {}).get('message', ''))

    def test_model_review_uses_compact_catalog_and_validates_quotes(self):
        gate.model_review._CACHE.clear()
        captured = {}
        source = 'The decision emerged after the meeting.'
        def complete(**kwargs):
            captured.update(kwargs)
            return SimpleNamespace(parsed={'assessment': 'The accountable actor is unclear.', 'issues': [
                {'path': 'doc-1', 'pattern_id': 74, 'quote': 'The decision emerged', 'explanation': 'The text describes a consequential decision without identifying its owner.', 'repair': 'Ask who decided; do not invent an actor.', 'severity': 'P2'},
                {'path': 'doc-1', 'pattern_id': 74, 'quote': 'An invented quote', 'explanation': 'Wrong.', 'repair': 'Wrong.', 'severity': 'P1'}]})
        ctx = SimpleNamespace(llm=SimpleNamespace(complete_structured=complete))
        result = gate.model_review.analyze(ctx, {'doc.md': source}, {}, True)
        self.assertEqual(len(result['issues']), 1)
        self.assertEqual(result['rejected_findings'], 1)
        self.assertEqual(captured['task'], gate.model_review.TASK)
        self.assertEqual(captured['input'][0]['type'], 'text')
        payload = json.loads(captured['input'][0]['text'])
        self.assertEqual(len(payload['catalog']), 110)
        self.assertNotIn('references', payload)
        self.assertEqual(result['issues'][0]['path'], 'doc.md')
        excluded = gate.model_review.analyze(ctx, {'doc.md': source}, {}, True, {'doc.md': [74]})
        self.assertEqual(excluded['issues'], [])

    def test_model_review_is_opt_in_and_handles_bad_responses(self):
        self.assertFalse(gate._tool_review({'action': 'analyze', 'paths': ['not-read.md']})['ok'])
        gate.model_review._CACHE.clear()
        ctx = SimpleNamespace(llm=SimpleNamespace(complete_structured=lambda **kwargs: SimpleNamespace(parsed=None)))
        result = gate.model_review.analyze(ctx, {'doc.md': 'A complete sentence.'}, {})
        self.assertFalse(result['ok'])
        self.assertEqual(result['not_reviewed'], ['doc.md'])


if __name__ == '__main__': unittest.main()
