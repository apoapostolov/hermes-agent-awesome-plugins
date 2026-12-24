"""Mask protected Markdown spans without destroying line or paragraph boundaries."""
from __future__ import annotations
import re

FENCE = re.compile(r'^ {0,3}(`{3,}|~{3,})(.*)$')
INLINE = re.compile(r'(`+)(?!`)([^\n]*?)(?<!`)\1(?!`)')
URL = re.compile(r'https?://[^\s<>\])]+')
PATH = re.compile(r'(?<!\w)(?:[A-Za-z]:[/\\]|(?:\.{0,2}/|~/))[\w./\\-]+')
QUOTES = re.compile(r'"[^"\n]{1,400}"|“[^”\n]{1,400}”')
QUOTES_PARA = re.compile(r'"[^"]{1,400}"|“[^”]{1,400}”')


def blank(text: str) -> str:
    return ''.join('\n' if char == '\n' else ' ' for char in text)


_DELIMITER_CELL = re.compile(r':?-{3,}:?')
_SPLIT_CELLS = re.compile(r'(?<!\\)\|')


def _cells(line: str) -> list[str]:
    stripped = line.strip()
    if stripped.startswith('|'):
        stripped = stripped[1:]
    if stripped.endswith('|'):
        stripped = stripped[:-1]
    return [cell.strip() for cell in _SPLIT_CELLS.split(stripped)]


def _is_delimiter(line: str) -> bool:
    cells = _cells(line)
    return bool(cells) and all(_DELIMITER_CELL.fullmatch(cell) for cell in cells)


def _table_lines(lines: list[str]) -> set[int]:
    """Line numbers of real GFM table rows, with or without outer pipes."""
    rows: set[int] = set()
    for index in range(1, len(lines)):
        delimiter, header = lines[index].strip(), lines[index - 1].strip()
        if '|' not in delimiter or '|' not in header or not _is_delimiter(delimiter):
            continue
        width = len(_cells(delimiter))
        if len(_cells(header)) != width:
            continue
        rows.update((index - 1, index))
        body = index + 1
        while body < len(lines) and lines[body].strip() and len(_cells(lines[body])) == width:
            rows.add(body)
            body += 1
    return rows


def _flush_prose(groups: dict[str, list[str]], buffer: list[str]) -> None:
    if not buffer:
        return
    joined = ''.join(buffer)
    groups['quotes'].extend(QUOTES_PARA.findall(joined))
    buffer.clear()


def protected_spans(text: str) -> dict[str, list[str]]:
    groups = {key: [] for key in ('frontmatter', 'fenced_code', 'inline_code', 'blockquotes', 'tables', 'quotes', 'urls', 'paths', 'headings')}
    lines = text.splitlines(keepends=True)
    tables = _table_lines(lines)
    prose_buffer: list[str] = []
    index = 0
    if lines and lines[0].strip() == '---':
        for end in range(1, len(lines)):
            if lines[end].strip() in ('---', '...'):
                groups['frontmatter'].append(''.join(lines[:end + 1]))
                index = end + 1
                break
    while index < len(lines):
        line = lines[index]
        match = FENCE.match(line)
        if match:
            _flush_prose(groups, prose_buffer)
            fence = match[1]
            end = index + 1
            closing = re.compile(r'^ {0,3}' + re.escape(fence[0]) + '{' + str(len(fence)) + r',}\s*$')
            while end < len(lines) and not closing.match(lines[end]):
                end += 1
            end = min(end + 1, len(lines))
            groups['fenced_code'].append(''.join(lines[index:end]))
            index = end
            continue
        if line.lstrip().startswith('>'):
            _flush_prose(groups, prose_buffer)
            groups['blockquotes'].append(line)
        elif index in tables:
            _flush_prose(groups, prose_buffer)
            groups['tables'].append(line)
        elif re.match(r'^ {0,3}#{1,6}\s', line):
            _flush_prose(groups, prose_buffer)
            groups['headings'].append(line)
        elif not line.strip():
            _flush_prose(groups, prose_buffer)
        else:
            inline = INLINE.findall(line)
            groups['inline_code'].extend(''.join((fence, body, fence)) for fence, body in inline)
            masked = INLINE.sub(lambda m: blank(m[0]), line)
            groups['urls'].extend(URL.findall(masked))
            groups['paths'].extend(PATH.findall(masked))
            prose_buffer.append(masked)
        index += 1
    _flush_prose(groups, prose_buffer)
    return groups


def prose(text: str, keep_tables: bool = False, keep_headings: bool = False, keep_urls: bool = False) -> str:
    groups = protected_spans(text)
    spans = [
        span
        for category, group in groups.items()
        if not (
            category == 'tables' and keep_tables
            or category == 'headings' and keep_headings
            or category == 'urls' and keep_urls
        )
        for span in group
    ]
    # Blank outer spans before nested ones. A heading or table row containing
    # inline code or a URL would otherwise be altered by the inner mask first,
    # so the outer span would no longer match and its text would leak into prose.
    for span in sorted(spans, key=len, reverse=True):
        text = text.replace(span, blank(span))
    # Keep a link's reader-facing label; do not count its destination as prose.
    text = re.sub(r'\[([^]\n]+)\]\([^\n)]*\)', r'\1', text)
    return text
