from base64 import b64decode
from io import BytesIO
from zipfile import ZipFile

import pytest
from docx import Document
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.shared import Mm
from httpx import ASGITransport, AsyncClient
from pypdf import PdfReader
from sqlalchemy import text

from app.db.rls_context import bind_candidate_identity, verified_access_claims
from app.modules.thesis import format_runs
from app.modules.thesis.format_checks import FormatRules
from app.modules.thesis.format_documents import annotated_copy, check_documents
from scripts.acceptance_server import acceptance_environment
from tests.helpers import auth, login
from tests.pdf_samples import pdf_bytes

URL = '/api/v1/format-checks'
SETTINGS = '/api/v1/school-admin/sensitive-terms'


def bundle(files):
    out = BytesIO()
    with ZipFile(out, 'w') as z:
        for path, content in files.items():
            z.writestr(path, content)
    return out.getvalue()


def test_word_annotations_preserve_layout_and_anchor_to_section_text():
    doc = Document()
    doc.add_heading('课程研究', 0)
    doc.sections[0].page_width, doc.sections[0].page_height = Mm(210), Mm(297)
    doc.add_section().page_width = Mm(180)
    cell = doc.add_table(rows=1, cols=1).cell(0, 0)
    cell.paragraphs[0].add_run('表格内的结果').bold = True
    pixel = b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
    doc.add_picture(BytesIO(pixel))
    source = BytesIO()
    doc.save(source)
    data = source.getvalue()
    rules = FormatRules(require_a4=True, required_texts=['参考文献'])
    item, = check_documents(data, 'a.docx', None, '课程研究', '', '', rules)
    result = Document(BytesIO(annotated_copy(item, data, False)))
    assert [p.text for p in result.paragraphs] == [p.text for p in doc.paragraphs]
    assert len(result.sections) == 2 and len(result.inline_shapes) == 1
    paragraph = result.tables[0].cell(0, 0).paragraphs[0]
    assert paragraph.text == '表格内的结果' and paragraph.runs[0].bold
    messages = {c.comment_id: c.text for c in result.comments}
    section_id, = paragraph._p.xpath('./w:commentRangeStart/@w:id')
    assert '第 2 节' in messages[int(section_id)] and 'A4' in messages[int(section_id)]
    first_id, = result.paragraphs[0]._p.xpath('./w:commentRangeStart/@w:id')
    assert '全文' in messages[int(first_id)] and '参考文献' in messages[int(first_id)]


def test_word_annotations_fall_back_for_external_relationships():
    doc = Document()
    doc.add_paragraph('课程研究')
    doc.part.relate_to('https://example.invalid/external', RT.IMAGE, is_external=True)
    source = BytesIO()
    doc.save(source)
    data = source.getvalue()
    item, = check_documents(data, 'a.docx', None, '课程研究', '', '', FormatRules(min_pages=2))
    output = annotated_copy(item, data, False)
    with ZipFile(BytesIO(output)) as package:
        assert all(b'example.invalid' not in package.read(name) for name in package.namelist())
    copy = Document(BytesIO(output))
    assert '纯文字' in copy.paragraphs[0].text and any(p.text == '课程研究' for p in copy.paragraphs)
    assert any('页数' in c.text for c in copy.comments)


@pytest.mark.asyncio
async def test_format_check_ownership_batch_recovery_and_archived_exports(monkeypatch):
    async with acceptance_environment('operations') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            actors = [await login(client, name, runtime.seed_password)
                for name in ('school.wang', 'student.lin', 'pilot.school', 'platform.chen')]
            school, student, other, platform = map(auth, actors)
            body = dict(expected_version=0, terms=[{'text': '隐藏词表'}], format_rules={'min_pages': 3, 'required_texts': ['参考文献']})
            saved = (await client.put(SETTINGS, headers=school, json=body)).json()['data']
            rules = await client.get(URL + '/rules', headers=student)
            assert rules.status_code == 200 and '隐藏词表' not in rules.text
            code = rules.json()['data']['code']
            assert code == saved['format_code']
            assert (await client.get(URL, headers=platform)).status_code == 403
            doc = Document()
            doc.add_paragraph('课程研究')
            doc.add_paragraph('不应出现在检查结果中的原文')
            raw = BytesIO()
            doc.save(raw)
            archive = bundle({'a.pdf': pdf_bytes('课程研究'), 'b.docx': raw.getvalue(), 'c.pdf': b'broken'})
            roster = '学号,中文题名,英文题名,文件名\n001,课程研究,,a.pdf\n002,课程研究,Course,b.docx\n003,题名,,c.pdf\n004,缺稿,,d.pdf'
            files = {'file': ('papers.zip', archive), 'roster': ('students.csv', roster.encode())}
            def send(actor, key, uploads=files, **extra):
                return client.post(URL, headers={**actor, 'Idempotency-Key': key}, files=uploads,
                                   data={'code': code, **extra})
            assert (await send(student, 'bad-role')).status_code == 403
            assert (await send(school, 'path', {**files, 'file': ('papers.zip', bundle({'../x.pdf': b'a'}))})).status_code == 422
            duplicate = ('students.csv', roster.replace('002,', '001,').encode())
            assert (await send(school, 'duplicate', {**files, 'roster': duplicate})).status_code == 422
            result = await send(school, 'batch-123')
            assert result.status_code == 200, result.text
            assert '不应出现在' not in result.text and '隐藏词表' not in result.text
            run = result.json()['data']
            assert (await send(school, 'batch-123')).json()['data']['id'] == run['id']
            assert (await client.get(URL, headers=school)).json()['data']['total'] == 1
            for actor in actors:
                async with runtime.session_factory() as session:
                    await bind_candidate_identity(session, verified_access_claims(actor['access_token']))
                    assert await session.scalar(text('SELECT count(*) FROM format_check_runs')) == (1 if actor == actors[0] else 0)
            a, b, c, d = run['items']
            assert a['student_no'] == '001' and a['page_count'] == 1 and len(a['issues']) == 2
            assert b['page_count'] is None and c['error'] and d['error']
            detail = f"{URL}/{run['id']}"
            for user in [student, other]:
                assert (await client.get(URL, headers=user)).json()['data']['total'] == 0
                assert (await client.get(detail, headers=user)).status_code == 404
                assert (await client.get(detail + '/0/report.pdf', headers=user)).status_code == 404
            assert (await client.get(detail + '/2/report.pdf', headers=school)).status_code == 404
            single = {'file': ('only.docx', raw.getvalue())}
            assert (await send(school, 'batch-123', single, title='课程研究')).status_code == 409
            assert (await send(student, 'single-123', single, title='课程研究')).status_code == 200
            # A school may save new rules while a long check is still being processed.
            worker = format_runs.run_in_threadpool
            async def change_during_check(*args):
                items = await worker(*args)
                changed = await client.put(SETTINGS, headers=school, json=dict(expected_version=1, terms=[], format_rules={}))
                assert changed.status_code == 200
                return items

            with monkeypatch.context() as patch:
                patch.setattr(format_runs, 'run_in_threadpool', change_during_check)
                assert (await send(student, 'in-flight', single, title='课程研究')).status_code == 409
            assert (await client.get(URL, headers=student)).json()['data']['total'] == 1
            assert (await send(student, 'stale-123', single, title='课程研究')).status_code == 409
            pdf = await client.get(detail + '/0/report.pdf', headers=school)
            assert '参考文献' in PdfReader(BytesIO(pdf.content)).pages[0].extract_text()
            word = detail + '/1/annotated.docx'
            assert (await client.post(word, files={'file': ('b.docx', b'changed')}, headers=school)).status_code == 422
            response = await client.post(word, files={'file': files['file']}, headers=school)
            assert response.status_code == 200
            annotated = Document(BytesIO(response.content))
            assert any('参考文献' in c.text for c in annotated.comments)
            assert any('课程研究' in p.text for p in annotated.paragraphs)
