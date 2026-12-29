"""Personal, advisory format checks. No thesis, eligibility or submitted file is modified."""
from hashlib import sha256
from io import BytesIO
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Form, Header, Query, Request, Response, UploadFile
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Paragraph, SimpleDocTemplate
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool
from xml.sax.saxutils import escape

from app.core.config import get_settings
from app.core.exceptions import AppError
from app.core.response import ok
from app.db.session import get_session
from app.modules.audit.service import record, remember, replay
from app.modules.auth.deps import CurrentUser, require_roles
from app.modules.thesis.check_pdf import FONT, _pages
from app.modules.thesis.format_checks import FormatRules, format_code
from app.modules.thesis.format_documents import MIB, annotated_copy, check_documents, invalid
from app.modules.thesis.models import FormatCheckRun as Run
from app.modules.thesis.sensitive_terms import terms_lock
from app.shared.enums import RoleCode

router = APIRouter(prefix='/api/v1/format-checks', tags=['format-checks'])
roles = require_roles(RoleCode.SCHOOL_REVIEWER, RoleCode.STUDENT)
NO_STORE = {'Cache-Control': 'no-store'}


async def settings(session, current, expected_code=None):
    row = (await session.execute(text('SELECT * FROM current_format_rules()'))).one_or_none()
    version, rules = row or (0, {})
    code = format_code(current.tenant_id, version)
    if expected_code is not None and expected_code != code:
        raise AppError('VERSION_CONFLICT', 409, '检测码已更新，请刷新规则后重试')
    return dict(version=version, rules=FormatRules.model_validate(rules).model_dump(), code=code)


def own(current):
    return select(Run).where(Run.tenant_id == current.tenant_id, Run.actor_id == current.id,
                             Run.role == current.role)


def missing():
    return AppError('RESOURCE_NOT_FOUND', 404, '记录不存在或不可见')


async def find(session, current, run_id):
    run = await session.scalar(own(current).where(Run.id == run_id))
    if not run:
        raise missing()
    return run


def summary(run):
    return dict(id=str(run.id), batch=run.batch, code=format_code(run.tenant_id, run.rules_version),
                created_at=run.created_at.isoformat(), title=run.items[0]['title'], total=len(run.items),
                failed=sum('error' in item for item in run.items),
                flagged=sum(bool(item['issues']) for item in run.items))


def detail(run):
    return dict(**summary(run), rules=run.rules,
                items=[{k: v for k, v in item.items() if k != 'digest'} for item in run.items])


async def read_file(file, limit=50 * MIB):
    limit = min(limit, get_settings().max_upload_bytes)
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise AppError('FILE_TOO_LARGE', 413, f'文件超过 {limit // MIB} MB 限制')
    if not data:
        raise invalid('请上传非空文件')
    return data


@router.get('/rules')
async def rules(response: Response, current: CurrentUser = Depends(roles), session: AsyncSession = Depends(get_session)):
    response.headers.update(NO_STORE)
    return ok(await settings(session, current))


@router.get('')
async def history(response: Response, offset: int = Query(0, ge=0), limit: int = Query(10, ge=1, le=30),
                  current: CurrentUser = Depends(roles), session: AsyncSession = Depends(get_session)):
    response.headers.update(NO_STORE)
    query = own(current)
    total = await session.scalar(query.with_only_columns(func.count(), maintain_column_froms=True))
    rows = await session.scalars(query.order_by(Run.created_at.desc(), Run.id.desc()).offset(offset).limit(limit))
    return ok(dict(total=total, items=[summary(run) for run in rows]))


@router.get('/{run_id}')
async def show(run_id: UUID, response: Response, current: CurrentUser = Depends(roles),
               session: AsyncSession = Depends(get_session)):
    response.headers.update(NO_STORE)
    return ok(detail(await find(session, current, run_id)))


@router.post('')
async def check(request: Request, response: Response, file: UploadFile, code: str = Form(max_length=40),
                roster: UploadFile | None = None, title: str = Form('', max_length=300),
                english_title: str = Form('', max_length=500), student_no: str = Form('', max_length=64),
                key: str = Header(alias='Idempotency-Key', min_length=1, max_length=100),
                current: CurrentUser = Depends(roles), session: AsyncSession = Depends(get_session)):
    response.headers.update(NO_STORE)
    name = file.filename or ''
    batch = name.lower().endswith('.zip')
    if (batch or roster or student_no) and current.role != RoleCode.SCHOOL_REVIEWER:
        raise AppError('ACCESS_DENIED', 403, '仅学校审核员可按学生信息检测')
    if batch != bool(roster) or (roster and not (roster.filename or '').lower().endswith('.csv')):
        raise invalid('批量检测需要 ZIP 和学生信息 CSV，单篇请选择 PDF 或 DOCX')
    data = await read_file(file)
    sheet = await read_file(roster, MIB) if roster else None
    payload = dict(tenant=current.tenant_id, role=current.role, code=code, name=name, title=title,
                   english_title=english_title, student_no=student_no, file=sha256(data).hexdigest(),
                   sheet=sha256(sheet).hexdigest() if sheet else None)
    previous = await replay(session, current, key, 'format-checks', payload)
    if previous:
        return ok(detail(await find(session, current, UUID(previous['id']))))
    config = await settings(session, current, code)
    items = await run_in_threadpool(check_documents, data, name, sheet, title, english_title, student_no,
                                    FormatRules.model_validate(config['rules']))
    # Serialize only the final version check and insert with school rule edits.
    await terms_lock(session, current.tenant_id)
    await settings(session, current, code)
    run = Run(tenant_id=current.tenant_id, actor_id=current.id, role=current.role, batch=batch,
              rules_version=config['version'], rules=config['rules'], items=items)
    session.add(run)
    await session.flush()
    output = detail(run)
    await remember(session, current, key, 'format-checks', payload, {'id': str(run.id)})
    await record(session, user=current, action='format_check', object_type='format_check_run',
                 object_id=str(run.id), request_id=request.state.request_id,
                 detail=dict(total=len(items), failed=output['failed'], rules_version=run.rules_version))
    await session.commit()
    return ok(output)


def report_pdf(run, item):
    out = BytesIO()
    doc = SimpleDocTemplate(out, pagesize=A4, title='论文格式检测报告', author='论文盲审平台')
    body = ParagraphStyle('body', fontName=FONT, fontSize=11, leading=18, wordWrap='CJK', spaceAfter=6)
    heading = ParagraphStyle('heading', parent=body, fontSize=16, leading=24, textColor='#174a79')
    story = []

    def line(value, style=body):
        story.append(Paragraph(escape(value), style))

    line('论文格式检测报告', heading)
    line(item['title'])
    if item['english_title']:
        line(item['english_title'])
    checked = run.created_at.astimezone(ZoneInfo('Asia/Shanghai'))
    line(f"检测码 {format_code(run.tenant_id, run.rules_version)}　{checked:%Y-%m-%d %H:%M} 北京时间")
    r = run.rules
    requirements = []
    if r['min_pages']:
        requirements.append(f"至少 {r['min_pages']} 页")
    if r['max_pages']:
        requirements.append(f"至多 {r['max_pages']} 页")
    if r['require_a4']:
        requirements.append('纸张 A4')
    if r['required_texts']:
        requirements.append('必含文字 ' + '、'.join(r['required_texts']))
    line('本次要求　' + '，'.join(requirements or ['仅核对题名']))
    line(f"PDF 共 {item['page_count']} 页" if item['page_count'] else 'DOCX 正文与分节核对，分页以定稿 PDF 为准')
    line('检测结果', heading)
    for i, issue in enumerate(item['issues'], 1):
        line(f"{i}. {issue['message']}" + ('　' + _pages(issue['pages']) if issue.get('pages') else ''))
    if not item['issues']:
        line('按本次规则未发现格式提示')
    line('独立预检仅供修改参考，不替代匿名核验和正式送审。')
    doc.build(story)
    return out.getvalue()


async def download(session, current, run_id, index, file=None):
    run = await find(session, current, run_id)
    if index < 0 or index >= len(run.items) or 'error' in run.items[index]:
        raise missing()
    item = run.items[index]
    if file is None:
        body = await run_in_threadpool(report_pdf, run, item)
        mime, extension = 'application/pdf', 'pdf'
    else:
        if not item['filename'].lower().endswith('.docx'):
            raise missing()
        body = await run_in_threadpool(annotated_copy, item, await read_file(file),
                                       (file.filename or '').lower().endswith('.zip'))
        mime, extension = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'
    await record(session, user=current, action='download_format_report', object_type='format_check_run',
                 object_id=str(run.id), detail=dict(index=index, format=extension))
    await session.commit()
    return Response(body, media_type=mime, headers={**NO_STORE,
        'Content-Disposition': f'attachment; filename="format-{run_id}-{index+1}.{extension}"'})


@router.get('/{run_id}/{index}/report.pdf')
async def pdf(run_id: UUID, index: int, current: CurrentUser = Depends(roles), session: AsyncSession = Depends(get_session)):
    return await download(session, current, run_id, index)


@router.post('/{run_id}/{index}/annotated.docx')
async def word(run_id: UUID, index: int, file: UploadFile, current: CurrentUser = Depends(roles),
               session: AsyncSession = Depends(get_session)):
    return await download(session, current, run_id, index, file)
