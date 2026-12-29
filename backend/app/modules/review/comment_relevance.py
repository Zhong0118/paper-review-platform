"""Local lexical hints only. Never return paper text, filenames, or extracted terms."""
import re
import unicodedata
from uuid import UUID

from starlette.concurrency import run_in_threadpool

from app.core.exceptions import AppError
from app.modules.files.models import FileObject
from app.modules.files.pdf import extract_pdf_pages, validated_bytes
from app.shared.enums import ExpertTaskStatus


# Only an explicit statement of the paper's subject warrants an acknowledgement.
# A lack of common vocabulary in ordinary criticism is not evidence of a mismatch.
SUBJECT = re.compile(
    r'(?:^|[。！？；.!?;\n])\s*(?:'
    r'(?:本论文|本文|该文|本研究|本篇论文|该论文|论文|文章|作者|课题)'
    r'(?:(?:主要|重点)(?:探讨|研究|分析)了?|(?:主要|重点)?(?:围绕|聚焦于?|探讨了|研究了|分析了|关注(?:的是|了)?)'
    r'|以(?=[^，。！？；\n]{2,60}(?:为研究对象|作为|为例)))'
    r'|(?:this|the)\s+(?:paper|study|thesis)\s+(?:examines|investigates|focuses on|explores)\s+)'
    r'\s*(?P<subject>[^，。！？；：、,.!?;\n]{2,60}?)(?=展开|开展|进行|作为|为研究对象|为例|的研究|[，。！？；：、,.!?;\n]|$)',
    re.IGNORECASE,
)
COMMON = re.compile(
    r'研究|本文|论文|问题|内容|分析|方法|实验|结果|结论|提出|相关|方面|主要|工作|样本|理论|应用|实践|设计|'
    r'现有|情况|影响|不同|意义|创新|领域|重要|价值|具有|一定|采用|作者|文章|观点|补充|建议|明确|系统地'
)


def _terms(value):
    text = unicodedata.normalize('NFKC', value).casefold()
    text = re.sub(r'(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])', '', text)
    for hit in re.finditer(r'[\u3400-\u9fff]+|[a-z][a-z0-9-]{3,}', COMMON.sub(' ', text)):
        chunk = hit.group()
        if chunk.isascii():
            if chunk not in {'this', 'that', 'with', 'from', 'study', 'paper', 'research', 'analysis'}:
                yield chunk
        else:
            for index in range(len(chunk) - 2):
                yield chunk[index:index + 3]


def compare_topic(payload, material):
    from app.modules.review.comment_checks import text_fields

    statements = []
    fields = [(name, text) for name, text in text_fields(payload) if name != 'recommendation']
    for field, text in fields:
        for match in SUBJECT.finditer(text):
            terms = set(_terms(match['subject']))
            if terms:
                statements.append((field, match.span('subject'), terms))
    # Keep only terms from the review in memory. Scan the PDF vocabulary once.
    wanted = {term for _, _, terms in statements for term in terms}
    if not wanted:
        wanted = {term for _, text in fields for term in _terms(text)}
    available = False
    shared = set()
    for term in _terms(material):
        available = True
        if term in wanted:
            shared.add(term)
            if not statements or shared == wanted:
                break
    if not available:
        return 'UNAVAILABLE', None
    for field, (start, end), terms in statements:
        if terms.isdisjoint(shared):
            return 'NO_SHARED_TERMS', dict(code='REVIEW_TOPIC_MISMATCH', field=field,
                start=start, end=end, severity='WARN', suggestion=None,
                message='评语描述的研究主题与本次可核对材料未找到相同词组，请核实是否对应本篇论文')
    return ('SHARED_TERMS' if shared else 'INSUFFICIENT_TERMS'), None


def _check_document(payload, title, document, correction):
    pages = []
    if document:
        try:
            pages = extract_pdf_pages(validated_bytes(document, parse_pdf=False))['pages']
        except AppError:
            # A broken or unavailable file must not be counted as a body check.
            pass
    body = [page['text'] for page in pages if not page['uncertain']]
    status, finding = compare_topic(payload, '。'.join([title, *body]))
    return {'status': status, 'pages_checked': len(body), 'pages_total': len(pages),
            'correction': correction}, finding


async def topic_check(session, user, task, round_, payload):
    from app.modules.dispatch.service import materials

    # Completed tasks never regain file access when a correction is approved.
    document = None
    correction = task.status == ExpertTaskStatus.SUBMITTED
    if task.status == ExpertTaskStatus.IN_REVIEW:
        files = (await materials(session, user, task.id))['files']
        if files:
            document = await session.get(FileObject, UUID(files[0]['file_id']))
    title = round_.anonymous_title if round_.anonymous_title != '匿名论文' else ''
    return await run_in_threadpool(_check_document, payload, title, document, correction)
