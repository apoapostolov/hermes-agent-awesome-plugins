"""Extraction reports failures instead of pretending a zero-word success."""
import importlib.util
import io
import sys
import tempfile
import types
import unittest
import uuid
import zlib
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    'vg_extraction_test', ROOT / '__init__.py', submodule_search_locations=[str(ROOT)]
)
gate = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = gate
spec.loader.exec_module(gate)


class Context:
    def __init__(self, **config):
        self.config = config

    def get_config(self, key, default=None):
        return self.config.get(key, default)


def make_pdf(path: Path, text: str, compress: bool = False) -> None:
    body = ("BT /F1 12 Tf 72 720 Td (" +
            text.replace("(", r"\(").replace(")", r"\)") + ") Tj ET").encode()
    stream = zlib.compress(body) if compress else body
    filt = b" /Filter /FlateDecode" if compress else b""
    path.write_bytes(
        b"%PDF-1.4\n"
        b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n"
        b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n"
        b"3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj\n"
        b"4 0 obj << /Length " + str(len(stream)).encode() + filt + b" >>\nstream\n" +
        stream + b"\nendstream endobj\n"
        b"5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n"
        b"trailer << /Root 1 0 R >>\n%%EOF\n"
    )


class ExtractionStatusTest(unittest.TestCase):
    def setUp(self):
        self.ctx = Context(mode='improve', min_words=0, vale_mode='off')
        gate._CTX = self.ctx
        gate._root_settings = lambda: {}
        gate._current_profile = lambda: 'default'
        gate._TURN_RECORDS.clear()
        gate._REVIEWED.clear()
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)

    def test_corrupt_pdf_is_not_a_successful_zero_word_check(self):
        broken = Path(self.tmp.name) / 'broken.pdf'
        broken.write_bytes(b'this is not a pdf at all')
        result = gate._tool_check({'paths': [str(broken)]})
        self.assertFalse(result['ok'], result)
        report = result['checks'][0]
        self.assertFalse(report.get('ok', True), report)
        extraction = report.get('extraction') or {}
        self.assertFalse(extraction.get('ok', True), extraction)
        self.assertIn(extraction.get('status'), {'failed', 'error'})
        self.assertTrue(report.get('error') or extraction.get('error'))

    def test_pypdf_is_used_when_importable(self):
        original = sys.modules.get('pypdf')
        seen = {}

        class Page:
            def extract_text(self):
                return 'Pypdf sentinel prose.'

        class Reader:
            def __init__(self, source, *args, **kwargs):
                seen['source'] = source
                self.pages = [Page()]

        fake = types.SimpleNamespace(PdfReader=Reader)
        pdf = Path(self.tmp.name) / 'fake.pdf'
        pdf.write_bytes(b'%PDF-1.4\n%%EOF\n')
        sys.modules['pypdf'] = fake
        try:
            text, report = gate.extract.read_with_status(pdf)
        finally:
            if original is None:
                sys.modules.pop('pypdf', None)
            else:
                sys.modules['pypdf'] = original
        self.assertIn('Pypdf sentinel', text or '')
        self.assertEqual(report['extractor'], 'pypdf')
        self.assertTrue(report['ok'])

    def test_stdlib_fallback_still_reads_pdfs_without_pypdf(self):
        pdf = Path(self.tmp.name) / 'simple.pdf'
        make_pdf(pdf, 'In today’s world we delve. ' * 5, compress=True)
        with patch.dict(sys.modules, {'pypdf': None}):
            text, report = gate.extract.read_with_status(pdf)
        self.assertTrue(text and 'delve' in text)
        self.assertEqual(report['extractor'], 'stdlib')
        self.assertTrue(report['ok'])

    def test_check_reports_per_file_extraction_status(self):
        good = Path(self.tmp.name) / 'good.md'
        good.write_text('The release adds a settings page.\n', encoding='utf-8')
        result = gate._tool_check({'paths': [str(good)]})
        self.assertTrue(result['ok'], result)
        report = result['checks'][0]
        self.assertEqual(report.get('status'), 'ok')
        self.assertEqual(report.get('extraction', {}).get('status'), 'ok')
        self.assertTrue(report.get('extraction', {}).get('ok'))

    def test_gate_surfaces_failed_extraction(self):
        broken = Path(self.tmp.name) / 'broken.pdf'
        broken.write_bytes(b'not a pdf')
        outcome = gate._on_pre_verify(
            attempt=0, session_id='extract-gate-' + uuid.uuid4().hex,
            changed_paths=[str(broken)])
        self.assertIsNotNone(outcome, 'the gate silently accepted an unreadable prose file')
        self.assertIn('broken.pdf', outcome.get('message', ''))
        statuses = outcome.get('extraction') or []
        self.assertTrue(statuses)
        self.assertEqual(statuses[0].get('status'), 'failed')


if __name__ == '__main__':
    unittest.main(verbosity=2)
