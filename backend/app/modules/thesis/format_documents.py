"""Bounded, transient inspection. Never persist original documents or extracted text."""
from collections import Counter
import csv
from hashlib import sha256
from io import BytesIO, StringIO
import re
from stat import S_ISLNK
import unicodedata
from zipfile import BadZipFile, ZIP_DEFLATED, ZIP_STORED, ZipFile
from zlib import error as ZlibError

from docx import Document
from docx.opc.exceptions import OpcError
from docx.oxml.exceptions import InvalidXmlError
from docx.text.paragraph import Paragraph
from lxml import etree

from app.core.exceptions import AppError
from app.modules.files.pdf import extract_pdf_pages
from app.modules.thesis.detector import normalized
from app.modules.thesis.format_checks import FormatRules, format_report

LIMIT = 20
MIB = 1024 * 1024
COLUMNS = ['学号', '中文题名', '英文题名', '文件名']
WORD = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'


def invalid(message):
    return AppError('VALIDATION_FAILED', 422, message)


def clean(value, limit, *, optional=False):
    value = value.strip()
    if ((not optional and not normalized(value)) or len(value) > limit or
            any(unicodedata.category(c) in ('Cc', 'Cs') or c in '\ufffe\uffff' for c in value)):
        raise invalid(f'请核对必填字段、控制字符及长度（最多 {limit} 字）')
    return value


def file_name(name):
    value = clean(name, 180)
    if value != name or any(c in value for c in '/\\:') or not value.lower().endswith(('.pdf', '.docx')):
        raise invalid('文件名不可包含路径或首尾空格，只支持 PDF、DOCX')
    return value


def archive(data):
    try:
        package = ZipFile(BytesIO(data))
    except (BadZipFile, ValueError, UnicodeError) as exc:
        raise invalid('无法读取压缩包，请上传未加密的 ZIP') from exc
    entries = {}
    size = 0
    if not 1 <= len(package.infolist()) <= LIMIT:
        raise invalid(f'每个 ZIP 需包含 1–{LIMIT} 篇论文')
    for info in package.infolist():
        name = file_name(info.orig_filename)
        if name in entries or S_ISLNK(info.external_attr >> 16) or info.flag_bits & 1:
            raise invalid('压缩包含重名、链接或加密文件，请整理后重试')
        size += info.file_size
        if size > 100 * MIB or info.file_size > 50 * MIB:
            raise invalid('解压后总计不能超过 100 MB，单篇不能超过 50 MB')
        entries[name] = info
    return package, entries


def read_entry(package, info, limit):
    if info.compress_type not in (ZIP_DEFLATED, ZIP_STORED) or info.file_size > limit:
        raise invalid('文件过大或压缩格式不支持')
    try:
        with package.open(info) as stream:
            data = stream.read(limit + 1)
            if len(data) != info.file_size:
                raise invalid('压缩包内文件大小不一致')
            return data
    except (BadZipFile, RuntimeError, NotImplementedError, EOFError, ZlibError) as exc:
        raise invalid('压缩包内文件损坏或已加密') from exc


def roster_rows(data):
    try:
        reader = csv.reader(StringIO(data.decode('utf-8-sig'), newline=''), strict=True)
        if next(reader, None) != COLUMNS:
            raise invalid('请使用模板的四列表头，不要增删或调换列')
        rows = []
        for i, row in enumerate(reader, 2):
            if not row:
                continue
            if len(row) != 4:
                raise invalid(f'清单第 {i} 行需要四列')
            no, title, english, name = row
            rows.append(dict(student_no=clean(no, 64), title=clean(title, 300),
                             english_title=clean(english, 500, optional=True), filename=file_name(name)))
            if len(rows) > LIMIT:
                raise invalid(f'清单最多 {LIMIT} 行')
    except (csv.Error, UnicodeError) as exc:
        raise invalid('学生信息表须为 UTF-8 编码的 CSV') from exc
    if not rows:
        raise invalid('学生信息表中没有数据')
    for field, label in [('filename', '文件名'), ('student_no', '学号')]:
        if any(count > 1 for count in Counter(r[field].casefold() for r in rows).values()):
            raise invalid(f'学生信息表中的{label}不能重复')
    return rows


def word_content(data):
    # Read only the main text part. Never open external relationships, macros or embedded objects.
    try:
        with ZipFile(BytesIO(data)) as doc:
            main = [f for f in doc.infolist() if f.filename == 'word/document.xml']
            if len(main) != 1 or len(doc.infolist()) > 3000:
                raise invalid('缺少有效的 Word 正文或内部文件过多')
            raw = read_entry(doc, main[0], 10 * MIB)
        root = etree.fromstring(raw, parser=etree.XMLParser(resolve_entities=False, no_network=True))
        if root.getroottree().docinfo.doctype or root.tag != WORD + 'document':
            raise invalid('请使用标准 DOCX，文档不能包含 DTD')
        paragraphs, sections = [], []
        count = 0
        for p in root.iter(WORD + 'p'):
            value = ''.join(t.text or '' for t in p.iter(WORD + 't')).strip()
            if value:
                count += len(value)
                if len(paragraphs) >= 15000 or count > 2_000_000:
                    raise invalid('DOCX 文字量超限，请使用 PDF')
                paragraphs.append(value)
        if not paragraphs:
            raise invalid('DOCX 正文为空，请使用 PDF')
        for section in root.iter(WORD + 'sectPr'):
            size = section.find(WORD + 'pgSz')
            if size is None:
                sections.append(None)
            else:
                sections.append(tuple(int(size.get(WORD + key)) * 25.4 / 1440 for key in ('w', 'h')))
        return paragraphs, sections
    except (BadZipFile, KeyError, ValueError, TypeError, OverflowError, etree.XMLSyntaxError) as exc:
        raise invalid('无法读取 DOCX，请检查文件或另存为标准 DOCX') from exc


def inspect_document(row, data, rules: FormatRules):
    issues = []
    if row['filename'].lower().endswith('.pdf'):
        pdf = extract_pdf_pages(data)
        count = len(pdf['pages'])
        first = ''.join(p['text'] for p in pdf['pages'][:2])
        issues = format_report(pdf, rules)['issues']
        if pdf['uncertain']:
            issues.append(dict(message='部分页面可能无法完整提取文字，请人工核对', uncertain=True))
        area = '前两页'
    else:
        paragraphs, sections = word_content(data)
        count = None
        first = ''.join(paragraphs[:30])
        area = '前 30 个正文段落'
        if rules.min_pages or rules.max_pages:
            issues.append(dict(kind='PAGE_COUNT', message='Word 分页受排版影响，请用定稿 PDF 核对页数', uncertain=True))
        if rules.require_a4:
            unknown = [i for i, size in enumerate(sections, 1) if size is None]
            if not sections or unknown:
                issues.append(dict(kind='PAPER_SIZE', message='未能读取全部分节纸张，请人工核对 A4',
                                   sections=unknown[:20], uncertain=True))
            wrong = [i for i, size in enumerate(sections, 1) if size and
                     any(abs(actual - expected) > 2 for actual, expected in zip(sorted(size), (210, 297)))]
            if wrong:
                issues.append(dict(kind='PAPER_SIZE', sections=wrong[:20],
                                   message='纸张不符合 A4 要求，涉及分节 ' + '、'.join(map(str, wrong[:20]))))
        texts = [normalized(p).casefold() for p in paragraphs]
        for term in rules.required_texts:
            target = normalized(term).casefold()
            if not any(target in t for t in texts):
                issues.append(dict(kind='REQUIRED_TEXT', message=f'正文段落未检出“{term}”，请核对'))
    first = normalized(first).casefold()
    for label, title in [('中文', row['title']), ('英文', row['english_title'])]:
        if title and normalized(title).casefold() not in first:
            issues.append(dict(kind='TITLE', message=f'{area}未检出登记的{label}题名，请核对', uncertain=True))
    return dict(**row, page_count=count, issues=issues, digest=sha256(data).hexdigest())


def check_documents(data, name, roster, title, english, number, rules):
    if roster is None:
        row = dict(student_no=clean(number, 64, optional=True), title=clean(title, 300),
                   english_title=clean(english, 500, optional=True), filename=file_name(name))
        return [inspect_document(row, data, rules)]
    rows = roster_rows(roster)
    package, entries = archive(data)
    extra = entries.keys() - {row['filename'] for row in rows}
    if extra:
        raise invalid(f'压缩包中有 {len(extra)} 个文件未列入清单，请先核对')
    items = []
    with package:
        for row in rows:
            try:
                if row['filename'] not in entries:
                    raise invalid('压缩包内缺少同名文件')
                raw = read_entry(package, entries[row['filename']], 50 * MIB)
                items.append(inspect_document(row, raw, rules))
            except AppError as exc:
                items.append(dict(**row, error=exc.message, issues=[], page_count=None))
    return items


# python-docx follows package relationships when loading a document. Inspect the
# whole package first, including headers, footers and their own relationships.
_LOCAL_FIELDS = {'PAGE', 'NUMPAGES', 'SECTION', 'SECTIONPAGES', 'TOC', 'REF', 'PAGEREF', 'SEQ', 'STYLEREF'}
_STATIC_RELATIONS = {
    'officeDocument', 'core-properties', 'extended-properties', 'custom-properties', 'thumbnail',
    'styles', 'stylesWithEffects', 'settings', 'webSettings', 'fontTable', 'theme', 'numbering',
    'customXml', 'customXmlProps', 'image', 'header', 'footer', 'footnotes', 'endnotes', 'comments',
    'commentsExtended', 'commentsIds', 'commentsExtensible', 'people',
}


def _static_package(package):
    entries = package.infolist()
    if (len({f.filename.casefold() for f in entries}) != len(entries)
            or sum(f.file_size for f in entries) > 100 * MIB):
        return False
    xml_size = 0
    for part in entries:
        name = part.orig_filename
        if (name != part.filename or S_ISLNK(part.external_attr >> 16) or part.flag_bits & 1
                or '\\' in name or '..' in name.split('/') or part.compress_type not in (ZIP_STORED, ZIP_DEFLATED)):
            return False
        if re.fullmatch(r'(word/media/[^/]+|docProps/thumbnail)\.(png|jpe?g|gif|bmp|tiff?)', name, re.I):
            continue
        xml_size += part.file_size
        if xml_size > 24 * MIB or not name.endswith(('.xml', '.rels')):
            return False
        root = etree.fromstring(read_entry(package, part, 10 * MIB),
                                parser=etree.XMLParser(resolve_entities=False, no_network=True))
        if root.getroottree().docinfo.doctype:
            return False
        if name.endswith('.rels'):
            for rel in root:
                target = rel.get('Target', '')
                if (rel.get('TargetMode', 'Internal') != 'Internal' or ':' in target or '\\' in target
                        or target.startswith('//') or rel.get('Type', '').rsplit('/', 1)[-1] not in _STATIC_RELATIONS):
                    return False
        if root.xpath('boolean(//@*[local-name()="src" or local-name()="href" or local-name()="base"]'
                      ' | //*[local-name()="OLEObject" or local-name()="control" or local-name()="altChunk"])'):
            return False
        for field in root.iter(WORD + 'instrText', WORD + 'fldSimple', WORD + 'delInstrText'):
            code = (field.get(WORD + 'instr') or field.text or '').strip().upper()
            if code and code.split()[0] not in _LOCAL_FIELDS:
                return False
    return True


def _section_anchors(doc):
    # The section properties of a non-final section live in its last paragraph.
    # Iterate the body in order, including paragraphs inside tables.
    anchors = {}
    section = 1
    for node in doc.element.body.iter(WORD + 'p', WORD + 'sectPr'):
        if node.tag == WORD + 'sectPr':
            section += 1
        elif section not in anchors:
            runs = [run for run in Paragraph(node, doc).runs if run.text.strip()]
            if runs:
                anchors[section] = runs[0]
    return anchors


def _with_comments(doc, anchors, issues):
    first = next(iter(anchors.values()))
    for issue in issues:
        # Missing text and page counts do not identify an offending paragraph.
        # Older reports also have no structured section locations.
        sections = issue.get('sections') or []
        for number in sections:
            if number in anchors:
                doc.add_comment(anchors[number], f'第 {number} 节 · ' + issue['message'], author='格式检测')
        if not sections or any(number not in anchors for number in sections):
            scope = '题名核对' if issue.get('kind') == 'TITLE' else '全文核对'
            doc.add_comment(first, scope + ' · ' + issue['message'], author='格式检测')
    if not issues:
        doc.add_comment(first, '按本次规则未发现格式提示。', author='格式检测')
    stream = BytesIO()
    doc.save(stream)
    return stream.getvalue()


def annotated_copy(item, data, zipped):
    if zipped:
        package, entries = archive(data)
        with package:
            if item['filename'] not in entries:
                raise invalid('请重新选择该次检测的原始 DOCX 或 ZIP')
            data = read_entry(package, entries[item['filename']], 50 * MIB)
    if sha256(data).hexdigest() != item['digest']:
        raise invalid('与本次检测的材料不一致，请选择原始 DOCX 或 ZIP')
    paragraphs, _ = word_content(data)
    try:
        with ZipFile(BytesIO(data)) as package:
            if _static_package(package):
                out = Document(BytesIO(data))
                anchors = _section_anchors(out)
                if anchors:
                    return _with_comments(out, anchors, item['issues'])
    except (AppError, BadZipFile, KeyError, ValueError, TypeError, AttributeError, RecursionError,
            etree.Error, OpcError, InvalidXmlError):
        # The main text may still be usable when secondary parts are malformed.
        pass
    out = Document()
    out.add_heading('论文格式核对 · 纯文字副本', level=1)
    out.add_paragraph('原件含外部资源或不支持的结构，仅保留正文文字和检测批注。图表和版式请参照原件。')
    first = out.add_paragraph(paragraphs[0]).runs[0]
    for paragraph in paragraphs[1:]:
        out.add_paragraph(paragraph)
    return _with_comments(out, {None: first}, item['issues'])
