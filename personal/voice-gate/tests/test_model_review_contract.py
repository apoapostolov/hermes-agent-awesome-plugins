"""Contract check for the host-owned LLM call in the model-review tool.

Hermes 1.0.8 accepts typed text/image blocks, not a bare JSON string. This
test exercises the shipped analyze() path and, when the installed Hermes
payload is present, feeds the captured call into the real SDK normalizer.
"""
import importlib.util
import sys
import unittest
import uuid
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    'voice_gate_model_contract_test', ROOT / '__init__.py',
    submodule_search_locations=[str(ROOT)],
)
gate = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = gate
spec.loader.exec_module(gate)


def installed_normalizer():
    """Return the installed 1.0.8 input normalizer, or None when unavailable."""
    try:
        from agent import plugin_llm
    except ImportError:
        candidates = [
            Path('/Applications/Hermes Agent.app/Contents/Resources/agent-payload/hermes-agent'),
            Path.home() / '.hermes' / 'hermes-agent',
        ]
        for candidate in candidates:
            if candidate.is_dir() and str(candidate) not in sys.path:
                sys.path.insert(0, str(candidate))
                try:
                    from agent import plugin_llm
                    break
                except ImportError:
                    continue
        else:
            return None
    return getattr(plugin_llm, '_build_structured_messages', None)


class ModelReviewContract(unittest.TestCase):
    def test_analyze_sends_a_typed_text_block_accepted_by_hermes(self):
        gate.model_review._CACHE.clear()
        captured = {}

        def complete(**kwargs):
            captured.update(kwargs)
            return SimpleNamespace(parsed={'assessment': 'No material issue.', 'issues': []})

        ctx = SimpleNamespace(llm=SimpleNamespace(complete_structured=complete))
        document = f'Probe {uuid.uuid4().hex}. The meeting ended without a recorded decision.'
        result = gate.model_review.analyze(ctx, {'probe.md': document}, {})

        self.assertTrue(result['ok'], result.get('error'))
        payload = captured.get('input')
        self.assertTrue(isinstance(payload, (list, tuple)), 'input must be a sequence of typed blocks')
        self.assertEqual(len(payload), 1)
        block = payload[0]
        self.assertIsInstance(block, dict)
        self.assertEqual(block.get('type'), 'text')
        self.assertIsInstance(block.get('text'), str)
        self.assertIn('probe.md', block['text'])

        normalizer = installed_normalizer()
        if normalizer is not None:
            normalizer(
                instructions=captured['instructions'], inputs=payload,
                json_mode=True, json_schema=captured.get('json_schema'),
                schema_name=captured.get('schema_name'), system_prompt=None,
            )


if __name__ == '__main__':
    unittest.main(verbosity=2)
