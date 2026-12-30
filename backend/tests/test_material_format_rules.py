from io import BytesIO

import pytest
from httpx import ASGITransport, AsyncClient
from pypdf import PdfReader, PdfWriter
from pypdf.generic import NameObject, NumberObject

from app.modules.files.pdf import extract_pdf_pages
from scripts.acceptance_server import acceptance_environment
from tests.helpers import attach_files, auth, create_draft, login, submit_current_draft
from tests.pdf_samples import pdf_bytes
from tests.test_rule_snapshot_migration import migrate


@pytest.mark.asyncio
async def test_preparation_queue_includes_old_pass_when_source_is_missing_or_detector_changed(client, db_session):
    from sqlalchemy import select
    from app.modules.thesis.models import AnonymizationCheck

    student = await login(client, 'student.lin')
    school = auth(await login(client, 'school.wang'))
    draft = await create_draft(client, student)
    await attach_files(client, student, draft['id'])
    submitted = await submit_current_draft(client, '/api/v1/theses/' + draft['id'] + ':submit',
                                           headers=auth(student), json={'version': draft['version']})
    assert submitted.json()['data']['stage'] == 'PREPARING'
    check = await db_session.scalar(select(AnonymizationCheck))
    source = check.source_metadata
    check.source_metadata = {**source, 'title_status': 'NOT_CHECKED'}
    await db_session.flush()
    queue = await client.get('/api/v1/school-review/preparation-queue', headers=school)
    [row] = queue.json()['data']
    assert row['title_unchecked'] and not row['title_not_found']
    for old in (None, {**source, 'terms_version': None}, {**source, 'detector_version': 'v3-sensitive-pages'}):
        check.source_metadata = old
        await db_session.flush()
        queue = await client.get('/api/v1/school-review/preparation-queue', headers=school)
        [row] = queue.json()['data']
        assert row['rules_changed'] and row['anonymization']['auto_conclusion'] == 'PASS'
        assert not row['title_not_found'] and not row['title_unchecked']


@pytest.mark.asyncio
async def test_bound_format_rules_are_versioned_school_scoped_and_advisory():
    settings = '/api/v1/school-admin/sensitive-terms'
    rules = {'min_pages': 2, 'max_pages': None, 'require_a4': True, 'required_texts': ['摘要', '参考文献']}
    body = {'expected_version': 0, 'terms': [{'text': '不公开词条'}], 'format_rules': rules}
    async with acceptance_environment('operations') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            tokens, reviewer, second = [await login(client, user, runtime.seed_password)
                                      for user in ('student.lin', 'school.wang', 'pilot.school')]
            student, school, other = auth(tokens), auth(reviewer), auth(second)
            response = await client.put(settings, headers=school, json=body)
            assert response.status_code == 200, response.text
            assert response.json()['data']['format_rules'] == rules
            assert 'format_rules' not in (await client.get(settings, headers=other)).json()['data']
            assert (await client.get(settings, headers=student)).status_code == 403
            assert (await client.put(settings, headers=school, json=body)).status_code == 409
            legacy = {'expected_version': 1, 'terms': body['terms']}
            saved = await client.put(settings, headers=school, json=legacy)
            assert saved.json()['data']['format_rules'] == rules

            draft = await create_draft(client, tokens)
            await attach_files(client, tokens, draft['id'], anonymous_bytes=pdf_bytes('摘 要'))
            path = '/api/v1/theses/' + draft['id']
            detail = (await client.get(path, headers=student)).json()['data']
            file = next(f for f in detail['current_version']['files'] if f['purpose'] == 'anonymous')
            for prefix in ('/api/v1/', '/api/v1/school-review/'):
                denied = await client.post(prefix + 'theses/' + draft['id'] + '/sensitive-checks', headers=school,
                                           json={'expected_version': detail['version'], 'file_id': file['file_id']})
                assert denied.status_code == 409
            assert (await client.get(path + '/sensitive-checks', headers=student)).json()['data']['total'] == 0
            checked = await client.post(path + '/sensitive-checks', headers=student, json={
                'expected_version': detail['version'], 'file_id': file['file_id']})
            assert checked.status_code == 200, checked.text
            assert '不公开词条' not in checked.text
            report = checked.json()['data']
            assert report['auto_conclusion'] == 'PASS'
            assert report['source_metadata']['origin'] == 'STUDENT'
            snapshot = report['source_metadata']['format_check']
            assert snapshot['rules'] == rules
            assert [issue['kind'] for issue in snapshot['issues']] == ['PAGE_COUNT', 'REQUIRED_TEXT']
            assert '参考文献' in snapshot['issues'][1]['message']
            submitted = (await submit_current_draft(client, path + ':submit', headers=student,
                                                   json={'version': detail['version']})).json()['data']
            assert submitted['stage'] == 'PREPARING'
            student_retry = await client.post(path + '/sensitive-checks', headers=student,
                json={'expected_version': submitted['version'], 'file_id': file['file_id']})
            assert student_retry.status_code == 409
            assert submitted['anonymization']['source_metadata']['origin'] == 'SUBMISSION'
            assert submitted['anonymization']['source_metadata']['format_check'] == snapshot
            queue = await client.get('/api/v1/school-review/preparation-queue', headers=school)
            row = next(item for item in queue.json()['data'] if item['id'] == draft['id'])
            assert row['title_not_found'] and row['format_issue_count'] == 2
            assert not row['rules_changed']
            assert row['anonymization'] == {'auto_conclusion': 'PASS'}
            assert '参考文献' not in queue.text
            rejected = migrate(runtime.schema, 'downgrade', '0037_expert_subdisciplines')
            assert rejected.returncode and 'would discard material format rules' in rejected.stderr
            cleared = await client.put(settings, headers=school, json={**legacy, 'expected_version': 2, 'format_rules': {}})
            assert 'format_rules' not in cleared.json()['data']
            latest = (await client.get(path, headers=student)).json()['data']['anonymization']
            assert latest['stale'] and latest['source_metadata']['format_check'] == snapshot
            queue = await client.get('/api/v1/school-review/preparation-queue', headers=school)
            assert next(item for item in queue.json()['data'] if item['id'] == draft['id'])['rules_changed']
            school_check = await client.post('/api/v1/school-review/theses/' + draft['id'] + '/sensitive-checks',
                headers=school, json={'expected_version': submitted['version'], 'file_id': file['file_id']})
            assert school_check.status_code == 200, school_check.text
            history = (await client.get(path + '/sensitive-checks', headers=student)).json()['data']
            assert [item['origin'] for item in history['items']] == ['SCHOOL', 'SUBMISSION', 'STUDENT']
            assert [item['current'] for item in history['items']] == [True, False, False]


def test_a4_media_box_counts_user_unit_and_uncertain_scan_stays_manual():
    from app.modules.thesis.format_checks import FormatRules, format_report

    writer = PdfWriter()
    writer.add_page(PdfReader(BytesIO(pdf_bytes('Ａｂ 摘 要'))).pages[0])
    page = writer.add_blank_page(width=421, height=298)
    page[NameObject('/UserUnit')] = NumberObject(2)
    writer.add_blank_page(width=612, height=792)
    output = BytesIO()
    writer.write(output)
    inspection = extract_pdf_pages(output.getvalue())
    rules = FormatRules(require_a4=True, required_texts=['ab摘要', '引用来源'], max_pages=3)
    paper, missing = format_report(inspection, rules)['issues']
    assert paper['kind'] == 'PAPER_SIZE' and paper['pages'] == [3] and not paper['uncertain']
    assert missing['kind'] == 'REQUIRED_TEXT' and '引用来源' in missing['message'] and missing['uncertain']
    assert format_report(inspection, FormatRules())['issues'] == []


def test_material_rule_limits_and_normalized_duplicates():
    from pydantic import ValidationError
    from app.modules.thesis.format_checks import FormatRules

    for invalid in [dict(min_pages=0), dict(min_pages=True), dict(max_pages=1001), dict(require_a4='yes'),
                    dict(min_pages=5, max_pages=4), dict(required_texts=['摘 要', '摘要']),
                    dict(required_texts=['\u200b\u200b']), dict(required_texts=['字']),
                    dict(required_texts=['试' * 41]), dict(required_texts=[f'字段{i}' for i in range(11)])]:
        with pytest.raises(ValidationError):
            FormatRules(**invalid)
