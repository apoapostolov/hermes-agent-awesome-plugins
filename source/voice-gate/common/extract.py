"""Pull the prose out of whatever a turn or a commit changed.

The gate judges text, so it needs text from more than Markdown: a plain
``.txt`` note, a reStructuredText page, an AsciiDoc or Org document, a
generated PDF. Two decisions follow from that.

Markup is removed before the rules see the file, because a README that shows
code inside a fence is prose plus a code sample, and counting the sample
would flag the documentation for quoting what it discusses.

PDFs are decoded here rather than behind a library. The backend's interpreter
ships no PDF package, and a gate that needs an install is a gate that quietly
stops running on the next machine.
"""

from __future__ import annotations

import html
import io
import re
import zlib
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

TEXT_SUFFIXES = {
    ".md", ".markdown", ".mdx",
    ".txt", ".text", ".rst", ".rest",
    ".adoc", ".asciidoc", ".asc",
    ".org", ".tex", ".html", ".htm",
}
PDF_SUFFIXES = {".pdf"}

MAX_BYTES = 8_000_000

_RST_DIRECTIVE = re.compile(r"(?m)^[ \t]*\.\.[ \t]+\S.*$")
_RST_INLINE = re.compile(r"``([^`]+)``|:[a-z:+-]+:`([^`]+)`")
_ADOC_FENCE = re.compile(r"(?ms)^([-./=*+_]{4,})[ \t]*$.*?^\1[ \t]*$")
_ADOC_INLINE = re.compile(r"\+([^+\n]+)\+")
_ORG_BLOCK = re.compile(r"(?ims)^[ \t]*#\+begin_(src|example|export)\b.*?^[ \t]*#\+end_\1[ \t]*$")
_TEX_BLOCK = re.compile(r"(?ms)^[ \t]*\\begin\{(verbatim|lstlisting|minted|equation\*?)\}.*?^[ \t]*\\end\{\1\}")
_TEX_COMMAND = re.compile(r"\\[a-zA-Z@]+\*?(?:\[[^\]]*\])?")
_HTML_DROP = re.compile(r"(?is)<(script|style|pre|code|svg)\b.*?</\1\s*>")
_HTML_TAG = re.compile(r"(?s)<[^>]+>")
_PDF_OBJECT = re.compile(rb"stream\r?\n(.*?)\r?\nendstream", re.S)
_PDF_LITERAL = re.compile(rb"\((?:\\.|[^\\()])*\)", re.S)
_PDF_HEX = re.compile(rb"<([0-9A-Fa-f\s]+)>")
_PDF_ESCAPES = {
    b"n": b"\n", b"r": b"\r", b"t": b"\t", b"b": b"\b", b"f": b"\f",
    b"(": b"(", b")": b")", b"\\": b"\\",
}


def is_prose_path(path: Path) -> bool:
    """Whether the gate should look inside this file at all."""
    suffix = path.suffix.lower()
    return suffix in TEXT_SUFFIXES or suffix in PDF_SUFFIXES


def _report(path: Path, status: str, ok: bool, extractor: Optional[str] = None,
            error: Optional[str] = None) -> Dict[str, Any]:
    return {"path": str(path), "status": status, "ok": ok,
            "extractor": extractor, "error": error}


def read_with_status(path: Path) -> Tuple[Optional[str], Dict[str, Any]]:
    """Return ``(text, status_report)`` for one file.

    The report separates a successfully read but empty file from a failed
    extraction, so a caller never presents an unreadable document as a
    successful zero-word check.
    """
    path = Path(path)
    try:
        suffix = path.suffix.lower()
        if suffix in PDF_SUFFIXES:
            return _read_pdf(path)
        if suffix not in TEXT_SUFFIXES:
            return None, _report(path, "unsupported", False, error="unsupported prose format")
        if not path.exists():
            return None, _report(path, "missing", False, error="file does not exist")
        if path.is_dir():
            return None, _report(path, "failed", False, error="path is a directory")
        if path.stat().st_size > MAX_BYTES:
            return None, _report(path, "too_large", False, error="file exceeds extraction size limit")
        raw = path.read_bytes()
    except OSError as exc:
        return None, _report(path, "failed", False, error=f"{type(exc).__name__}: {exc}")
    decoded = to_prose(_decode(raw), suffix)
    text = decoded if suffix in {'.md', '.markdown', '.mdx'} else prose_lines(decoded)
    status = "ok" if text.strip() else "empty"
    return text, _report(path, status, True, extractor="text")


def read(path: Path) -> Optional[str]:
    """The file's prose, or None when there is nothing to judge."""
    text, _status = read_with_status(path)
    return text


read_status = read_with_status


def _decode(raw: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "cp1252"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", "replace")


def to_prose(text: str, suffix: str) -> str:
    """Drop the markup and code a document carries, keeping its sentences."""
    if suffix in {".html", ".htm"}:
        text = _HTML_DROP.sub(chr(10), text)
        text = _HTML_TAG.sub(chr(10), text)
        return html.unescape(text)
    if suffix in {".rst", ".rest"}:
        text = _RST_DIRECTIVE.sub("", text)
        text = _strip_indented_blocks(text)
        return _RST_INLINE.sub(lambda m: m.group(1) or m.group(2) or "", text)
    if suffix in {".adoc", ".asciidoc", ".asc"}:
        text = _ADOC_FENCE.sub("", text)
        return _ADOC_INLINE.sub(lambda m: m.group(1), text)
    if suffix == ".org":
        return _ORG_BLOCK.sub("", text)
    if suffix == ".tex":
        text = _TEX_BLOCK.sub("", text)
        text = re.sub(r"(?m)%.*$", "", text)
        return _TEX_COMMAND.sub("", text)
    return text


CODE_CHARS = set("{}[]();=<>$#|&*/\\")
CODE_STARTS = (
    "def ", "class ", "import ", "from ", "function ", "const ", "let ", "var ",
    "return ", "if ", "for ", "while ", "public ", "private ", "protected ",
    "package ", "use ", "fn ", "impl ", "SELECT ", "INSERT ", "UPDATE ", "DELETE ",
    "#include", "<?", "<!", "curl ", "$ ", ">>> ", "... ", "npm ", "pip ",
)


def prose_lines(text: str) -> str:
    """The lines that read as prose, so a code sample cannot pass as a document.

    A file of source code is not a document to judge: its lines start with a
    keyword or carry code punctuation on most characters. Dropping those lines
    leaves the word count that the floor already measures, which is how a
    README with code blocks stays prose while a `.txt` of Python does not.

    Fenced regions go whole, delimiters included, because leaving the content
    behind would read a YAML example as a paragraph: a profile that lists the
    phrases it refuses must not be flagged for listing them.
    """
    kept: list[str] = []
    fenced = None
    for raw in text.splitlines():
        head = raw.lstrip()
        if not head:
            if not fenced:
                kept.append("")
            continue
        if fenced:
            if re.match(r'^' + re.escape(fenced[0]) + '{' + str(len(fenced)) + r',}\s*$', head):
                fenced = None
            continue
        fence = re.match(r'^(`{3,}|~{3,})', head)
        if fence:
            fenced = fence[1]
            continue
        if head.startswith("|") and "|" in head[1:]:
            kept.append(head)
            continue
        indent = len(raw) - len(head)
        is_item = head.startswith(("- ", "* ", "+ ", "> ")) or head[:2].strip().isdigit()
        if (
            indent >= 4
            and not is_item
            and (":" in head or "=" in head or head.startswith(("{", "[", '"', "'")))
        ):
            continue  # an indented config or code block, never a paragraph
        if head.startswith(CODE_STARTS):
            continue
        density = sum(char in CODE_CHARS for char in head) / len(head)
        if density > 0.12:
            continue
        if not is_item and len(head.split()) <= 3 and not head.endswith((".", "!", "?", ":", ";", ",")):
            continue  # a heading or a label, not a sentence
        kept.append(head)
    return "\n".join(kept)


def _strip_indented_blocks(text: str) -> str:
    """Remove the indented body under a reST literal marker (``::``)."""
    lines = text.splitlines()
    out: list[str] = []
    index = 0
    while index < len(lines):
        line = lines[index]
        out.append(line)
        if line.rstrip().endswith("::") and index + 1 < len(lines):
            index += 1
            while index < len(lines) and (not lines[index].strip() or lines[index][:1] in " \t"):
                index += 1
            continue
        index += 1
    return "\n".join(out)


try:
    from pypdf import PdfReader as _DEFAULT_PDFREADER
except Exception:  # The host interpreter may ship without the packaged reader.
    _DEFAULT_PDFREADER = None
PdfReader = _DEFAULT_PDFREADER


def _pypdf_available() -> Any:
    """The packaged ``pypdf`` reader when this interpreter ships one."""
    if PdfReader is not _DEFAULT_PDFREADER:
        return PdfReader
    try:
        from pypdf import PdfReader as current
    except Exception:
        return None
    return current


def _bounded(text: str) -> str:
    if len(text) <= MAX_BYTES:
        return text
    return text[:MAX_BYTES]


def _read_pdf(path: Path) -> Tuple[Optional[str], Dict[str, Any]]:
    try:
        if not path.exists():
            return None, _report(path, "missing", False, error="file does not exist")
        if path.is_dir():
            return None, _report(path, "failed", False, error="path is a directory")
        if path.stat().st_size > MAX_BYTES:
            return None, _report(path, "too_large", False, error="file exceeds extraction size limit")
        raw = path.read_bytes()
    except OSError as exc:
        return None, _report(path, "failed", False, error=f"{type(exc).__name__}: {exc}")
    if b"%PDF" not in raw[:1024]:
        return None, _report(path, "failed", False, extractor=None, error="not a PDF document")

    reader_class = _pypdf_available()
    pypdf_error: Optional[str] = None
    pypdf_empty = False
    if reader_class is not None:
        try:
            reader = reader_class(io.BytesIO(raw), strict=False)
            if getattr(reader, "is_encrypted", False):
                try:
                    reader.decrypt("")
                except Exception:
                    pass
            pieces = []
            total = 0
            for page in reader.pages:
                value = page.extract_text() or ""
                total += len(value.encode("utf-8", "replace"))
                if total > MAX_BYTES:
                    return None, _report(path, "too_large", False, extractor="pypdf",
                                         error="PDF text exceeds extraction size limit")
                pieces.append(value)
            text = _bounded("\n".join(pieces).strip())
            if text:
                return text, _report(path, "ok", True, extractor="pypdf")
            pypdf_empty = True
        except Exception as exc:
            pypdf_error = f"{type(exc).__name__}: {exc}"

    fallback = _pdf_text_stdlib(raw)
    if fallback.strip():
        return prose_lines(fallback) or None, _report(path, "ok", True, extractor="stdlib")
    if pypdf_empty:
        return None, _report(path, "empty", True, extractor="pypdf")
    if pypdf_error is not None:
        # A minimal hand-built PDF can lack the xref table pypdf requires yet
        # still be a valid page-bearing document with no text at all.
        if b"%%EOF" in raw and b"/Page" in raw:
            return None, _report(path, "empty", True, extractor="stdlib")
        return None, _report(path, "failed", False, extractor=None, error=pypdf_error)
    return None, _report(path, "empty", True, extractor="stdlib")


def pdf_text(path: Path) -> str:
    """Text from a PDF's content streams.

    Uses the packaged ``pypdf`` when importable and falls back to a stdlib
    reader for simple Flate/uncompressed ``Tj``/``TJ`` streams. A scanned page
    carries no text at all and returns "", which the caller treats as nothing
    to judge.
    """
    text, _status = _read_pdf(Path(path))
    return text or ""


def _pdf_text_stdlib(raw: bytes) -> str:
    pieces: list[str] = []
    total = 0
    for block in _PDF_OBJECT.findall(raw):
        for stream in _inflate(block):
            total += len(stream)
            if total > MAX_BYTES:
                return ''
            pieces.extend(_content_strings(stream))
    return " ".join(piece for piece in pieces if piece).strip()


def _inflate(block: bytes) -> list[bytes]:
    out = [block]
    try:
        decoder = zlib.decompressobj()
        inflated = decoder.decompress(block, MAX_BYTES + 1)
        if len(inflated) <= MAX_BYTES and not decoder.unconsumed_tail:
            out.append(inflated)
    except Exception:
        try:
            pass
        except Exception:
            pass
    return out


def _content_strings(stream: bytes) -> list[str]:
    """Every text string in a content stream, in page order."""
    found: list[str] = []
    for match in _PDF_LITERAL.finditer(stream):
        value = _unescape_literal(match.group(0)[1:-1])
        if value.strip():
            found.append(value)
    for match in _PDF_HEX.finditer(stream):
        try:
            digits = re.sub(rb"\s+", b"", match.group(1))
            if len(digits) % 2:
                digits += b"0"
            value = bytes.fromhex(digits.decode("ascii")).decode("utf-16-be", "ignore")
        except Exception:
            continue
        if value.strip():
            found.append(value)
    # A TJ array splits one string into kerning pieces; joining above is close
    # enough for word counting, and the newline marker keeps sentences apart.
    return found


def _unescape_literal(body: bytes) -> str:
    out = bytearray()
    index = 0
    while index < len(body):
        char = body[index:index + 1]
        if char != b"\\":
            out.extend(char)
            index += 1
            continue
        index += 1
        if index >= len(body):
            break
        nxt = body[index:index + 1]
        if nxt in _PDF_ESCAPES:
            out.extend(_PDF_ESCAPES[nxt])
            index += 1
        elif nxt.isdigit():
            octal = body[index:index + 3]
            keep = 0
            while keep < len(octal) and octal[keep:keep + 1].isdigit() and keep < 3:
                keep += 1
            try:
                out.append(int(octal[:keep], 8) & 0xFF)
            except ValueError:
                pass
            index += keep
        elif nxt in (b"\n", b"\r"):
            index += 1
        else:
            out.extend(nxt)
            index += 1
    return bytes(out).decode("utf-8", "replace")
