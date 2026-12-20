"""Approval-boundary checks for the optional Vale binary."""
import importlib.util
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    'voice_gate_vale_approval_test', ROOT / '__init__.py',
    submodule_search_locations=[str(ROOT)],
)
gate = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = gate
spec.loader.exec_module(gate)


class ValeApproval(unittest.TestCase):
    def test_digest_is_recomputed_even_when_size_and_mtime_hold(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            binary = root / gate.vale.binary_name()
            binary.write_bytes(b'first build')
            with patch.object(gate.vale, 'data_dir', return_value=root):
                gate.vale.record_approval(str(binary))
                self.assertTrue(gate.vale.approved(str(binary)))
                before = binary.stat()
                binary.write_bytes(b'last builds' if len(b'first build') == len(b'last builds') else b'second build')
                os.utime(binary, ns=(before.st_atime_ns, before.st_mtime_ns))
                self.assertEqual(binary.stat().st_size, before.st_size)
                self.assertFalse(gate.vale.approved(str(binary)))

    def test_arbitrary_override_is_not_trusted(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            data = root / 'plugin-data'
            data.mkdir()
            binary = root / 'foreign-vale'
            binary.write_bytes(b'foreign build')
            with patch.object(gate.vale, 'data_dir', return_value=data):
                self.assertIsNone(gate.vale.trusted_binary(str(binary)))
                gate.vale.record_approval(str(binary))
                self.assertFalse(gate.vale.approved(str(binary)))

    def test_status_does_not_persist_approval(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            binary = root / gate.vale.binary_name()
            binary.write_bytes(b'pinned build')
            with patch.object(gate.vale, 'data_dir', return_value=root), \
                    patch.object(gate.vale, 'status', return_value={'ok': True, 'resolved_binary': str(binary)}), \
                    patch.object(gate.vale, '_version_of', return_value='3.26.0'):
                result = gate._tool_vale({'action': 'status'})
            self.assertTrue(result['ok'])
            self.assertFalse(gate.vale._approval_file().exists())

    def test_check_requires_an_approved_installed_binary(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            binary = root / gate.vale.binary_name()
            binary.write_bytes(b'pinned build')
            document = root / 'doc.md'
            document.write_text('A document.\n', encoding='utf-8')
            with patch.object(gate.vale, 'data_dir', return_value=root), \
                    patch.object(gate.vale.subprocess, 'run') as run:
                result = gate._tool_vale({'action': 'check', 'paths': [str(document)]})
            self.assertFalse(result['ok'])
            self.assertIn('install', result['error'].lower())
            run.assert_not_called()


if __name__ == '__main__':
    unittest.main(verbosity=2)
