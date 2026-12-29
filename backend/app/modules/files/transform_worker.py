"""Standalone PDF worker; deployed inside the restricted Linux container only."""
import json
import logging
from io import BytesIO
from pathlib import Path

from pypdf import PdfReader, PdfWriter
from pypdf.generic import ArrayObject, ByteStringObject, ContentStream, DictionaryObject, IndirectObject, NameObject, StreamObject

FORBIDDEN = {'/OpenAction', '/AA', '/JS', '/JavaScript', '/EmbeddedFiles', '/EF',
             '/AcroForm', '/XFA', '/RichMedia', '/Launch', '/SubmitForm', '/GoToR',
             '/URI', '/Filespec', '/Annots'}


def _check_objects(root):
    pending, seen = [root], set()
    while pending:
        obj = pending.pop()
        if isinstance(obj, IndirectObject):
            key = (obj.idnum, obj.generation)
            if key in seen:
                continue
            seen.add(key)
            if len(seen) > 100000:
                raise ValueError('too many PDF objects')
            obj = obj.get_object()
        if isinstance(obj, DictionaryObject):
            if FORBIDDEN.intersection(obj) or isinstance(obj, StreamObject) and '/F' in obj:
                raise ValueError('active or external PDF content')
            pending.extend(obj.values())
        elif isinstance(obj, ArrayObject):
            pending.extend(obj)
        elif isinstance(obj, NameObject) and obj in FORBIDDEN:
            raise ValueError('active PDF content')


class _BoundedOutput(BytesIO):
    def __init__(self, limit):
        super().__init__()
        self.limit = limit

    def write(self, data):
        if self.tell() + len(data) > self.limit:
            raise ValueError('output too large')
        return super().write(data)


def _redaction_plan(entries, count):
    if len(entries) > 50:
        raise ValueError('too many selections')
    by_page = {}
    for entry in entries:
        number, term = entry['page'], entry['term']
        if (type(number) is not int or not 1 <= number <= count or not isinstance(term, str)
                or not term.strip() or len(term) > 64 or not term.isprintable()):
            raise ValueError('invalid selection')
        by_page.setdefault(number, set()).add(term)
    return by_page


def _mask(text, terms):
    # Mark the union of overlapping occurrences before replacing any character.
    marked = bytearray(len(text))
    for term in terms:
        start = 0
        while (pos := text.find(term, start)) >= 0:
            marked[pos:pos + len(term)] = b'\x01' * len(term)
            start = pos + 1
    if not any(marked):
        return text
    return ''.join(('*' if c.isascii() else '＊') if hit else c for c, hit in zip(text, marked))


def _codec(font):
    # A custom glyph index is not a character code, even with a readable ToUnicode map.
    if '/ToUnicode' in font:
        return None
    encoding = font.get('/Encoding')
    if font.get('/Subtype') == '/Type0':
        return {'/UniGB-UCS2-H': 'utf-16-be', '/UniGB-UTF16-H': 'utf-16-be',
                '/GB-EUC-H': 'gbk', '/GBK-EUC-H': 'gbk', '/GBK2K-H': 'gb18030'}.get(encoding)
    if font.get('/Subtype') in ('/Type1', '/TrueType') and encoding == '/WinAnsiEncoding':
        return 'cp1252'
    return None


def _redact(page, terms, writer):
    resources = page['/Resources']
    if resources.get('/XObject') or '/Contents' not in page:
        raise ValueError('cannot verify image or form content')
    before = page.extract_text()
    if any(term not in before for term in terms):
        raise ValueError('target missing')
    expected = _mask(before, terms)
    if any(term in expected for term in terms):
        raise ValueError('ambiguous replacement')

    # Preserve literal glyph bytes, including strings that look like PDFDocEncoding.
    stream = ContentStream(page['/Contents'], page.pdf, 'bytes')
    codec, stack = None, []
    for args, op in stream.operations:
        if op == b'q':
            stack.append(codec)
        elif op == b'Q':
            codec = stack.pop()
        elif op == b'Tf':
            codec = _codec(resources['/Font'][args[0]])
        elif op == b'gs' and '/Font' in resources['/ExtGState'][args[0]]:
            codec = None
        elif op == b'INLINE IMAGE' or (op in (b'BDC', b'DP') and '/ActualText' in args[-1]):
            raise ValueError('cannot verify alternate content')
        elif codec and op in (b'Tj', b'TJ', b"'", b'"'):
            parts = args[0] if op == b'TJ' else args
            # Preserve TJ positioning numbers and glyph boundaries when kerning splits a word.
            chunks = [(i, value.decode(codec)) for i, value in enumerate(parts) if isinstance(value, bytes)]
            text = ''.join(value for _, value in chunks)
            masked = _mask(text, terms)
            if masked == text:
                continue
            offset = 0
            for i, value in chunks:
                parts[i] = ByteStringObject(masked[offset:offset + len(value)].encode(codec))
                offset += len(value)

    # Never copy the old stream into the writer, even as an unreferenced object.
    target = writer.add_page(page, excluded_keys=['/Contents', '/Metadata', '/PieceInfo'])
    if len(stream.get_data()) > 2 * 1024 * 1024:
        raise ValueError('rewritten page too complex')
    target.replace_contents(stream.flate_encode())
    return expected


def transform(inputs, operation, plans, max_bytes):
    if (operation not in {'MERGE', 'EXTRACT', 'DELETE_PAGES', 'REDACT'} or not 1 <= len(inputs) <= 10
            or len(inputs) != len(plans) or sum(map(len, inputs)) > max_bytes
            or operation != 'MERGE' and len(inputs) != 1):
        raise ValueError('invalid conversion plan')
    try:
        writer = PdfWriter()
        writer.metadata = None
        total = 0
        expected = {}
        for raw, pages in zip(inputs, plans, strict=True):
            reader = PdfReader(BytesIO(raw), strict=True)
            if reader.is_encrypted:
                raise ValueError('encrypted PDF')
            _check_objects(reader.trailer)
            count = len(reader.pages)
            if not 1 <= count <= 1000 or not pages or len(pages) > 1000:
                raise ValueError('invalid page count')
            selections = {}
            if operation == 'REDACT':
                selections = _redaction_plan(pages, count)
                pages = range(1, count + 1)
            if any(type(p) is not int or not 1 <= p <= count for p in pages) or len(set(pages)) != len(pages):
                raise ValueError('invalid page selection')
            chosen = [p for p in range(1, count + 1) if p not in pages] if operation == 'DELETE_PAGES' else pages
            total += len(chosen)
            if not chosen or total > 1000:
                raise ValueError('empty or oversized output')
            for p in chosen:
                page = reader.pages[p - 1]
                content = page.get_contents()
                if content is not None and len(content.get_data()) > 2 * 1024 * 1024:
                    raise ValueError('page too complex')
                if p in selections:
                    expected[p] = _redact(page, selections[p], writer)
                else:
                    writer.add_page(page, excluded_keys=['/Metadata', '/PieceInfo'])
        output = _BoundedOutput(max_bytes)
        writer.write(output)
        if expected:
            result = PdfReader(output, strict=True)
            for number, text in expected.items():
                if result.pages[number - 1].extract_text() != text:
                    raise ValueError('incomplete or inaccurate replacement')
        return output.getvalue()
    except Exception as exc:
        raise ValueError('unsupported PDF or page selection') from exc


def main():
    import resource
    import signal
    logging.disable(logging.CRITICAL)
    # Fail closed even if an operator accidentally launches an unrestricted container.
    memory = Path('/sys/fs/cgroup/memory.max').read_text().strip()
    swap = Path('/sys/fs/cgroup/memory.swap.max').read_text().strip()
    if memory == 'max' or int(memory) > 512 * 1024 * 1024 or swap != '0':
        raise RuntimeError('memory limits unavailable')
    resource.setrlimit(resource.RLIMIT_AS, (512 * 1024 * 1024,) * 2)
    signal.alarm(60)
    request = json.loads(Path('/input/request.json').read_text())
    try:
        data = transform([Path(f'/input/{i}.pdf').read_bytes() for i in range(len(request['pages']))],
                         request['operation'], request['pages'], request['max_bytes'])
        Path('/output/result.pdf').write_bytes(data)
        Path('/output/result.json').write_text(json.dumps({'page_count': len(PdfReader(BytesIO(data)).pages)}))
    except (ValueError, MemoryError):
        raise SystemExit(2)


if __name__ == '__main__':
    main()
