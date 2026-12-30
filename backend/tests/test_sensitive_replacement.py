from io import BytesIO

import pytest
from httpx import ASGITransport, AsyncClient
from pypdf import PdfReader

from scripts.acceptance_server import acceptance_environment
from tests.helpers import attach_files, auth, create_draft, login
from tests.test_pdf_transforms import document


@pytest.mark.asyncio
async def test_only_current_student_report_can_replace_bound_anonymous_draft():
    async with acceptance_environment('empty') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            student, school = [await login(client, n, runtime.seed_password) for n in ('student.lin', 'school.wang')]
            rules = '/api/v1/school-admin/sensitive-terms'
            term = '东滨研究中心'
            config = {'terms': [{'text': term, 'severity': 'BLOCK'}], 'expected_version': 0}
            assert (await client.put(rules, json=config, headers=auth(school))).status_code == 200
            draft = await create_draft(client, student)
            path = '/api/v1/theses/' + draft['id']
            raw = document('遥感研究 ' + term + ' 联合' + term, term + ' 提供第二页资料')
            revision = await attach_files(client, student, draft['id'], anonymous_bytes=raw)

            async def detail():
                return (await client.get(path, headers=auth(student))).json()['data']

            def bindings(record):
                return {f['purpose']: f['file_id'] for f in record['current_version']['files']}

            before = await detail()
            files = bindings(before)
            version = {'expected_version': before['version']}

            async def check(file_id):
                response = await client.post(path+'/sensitive-checks', headers=auth(student), json={**version, 'file_id': file_id})
                assert response.status_code == 200
                return response.json()['data']

            report = await check(files['anonymous'])
            assert report['auto_conclusion'] == 'FAIL'
            assert report['report_id'] == (await detail())['anonymization']['report_id']
            indexes = [i for i, item in enumerate(report['findings']) if item.get('kind') == 'SCHOOL_TERM']
            assert len(indexes) == 2
            payload = {**version, 'file_id': files['anonymous'], 'report_id': report['report_id'], 'finding_indexes': indexes}

            def generate(key, actor=student, **updates):
                return client.post(path+'/pdf-redactions', headers=auth(actor, key), json={**payload, **updates})

            def finish(op, action='apply', rev=revision):
                return client.post('/api/v1/pdf-transforms/'+op['operation_id']+':'+action, json=version,
                                   headers={**auth(student), 'If-Draft-Revision': rev})

            assert (await generate('school', school)).status_code == 404
            assert (await generate('original', file_id=files['original'])).status_code == 404
            assert (await generate('unknown', finding_indexes=[500])).status_code == 422
            assert (await generate('title', finding_indexes=[len(report['findings']) - 1])).status_code == 422
            assert (await generate('duplicate', finding_indexes=indexes*2)).status_code == 422
            assert (await generate('custom', term='自填文字')).status_code == 422
            response = await generate('preview')
            assert response.status_code == 200, response.text
            preview = response.json()['data']
            assert (await generate('preview')).json()['data'] == preview
            assert bindings(await detail()) == files
            assert (await finish(preview, 'cancel')).json()['data']['status'] == 'CANCELLED'
            assert (await finish(preview)).status_code == 409
            assert bindings(await detail()) == files
            stale = (await generate('second')).json()['data']
            assert (await client.put(rules, json={**config,'expected_version': 1}, headers=auth(school))).status_code == 200
            assert (await finish(stale)).status_code == 409
            assert (await generate('old')).status_code == 409
            payload['report_id'] = (await check(files['anonymous']))['report_id']
            assert (await finish(stale)).status_code == 409
            ready = (await generate('current')).json()['data']
            assert (await finish(ready, rev='0' * 64)).status_code == 409
            assert (await finish(ready)).json()['data']['status'] == 'APPLIED'
            assert (await finish(ready)).status_code == 200
            after = await detail()
            assert bindings(after) == {**files, 'anonymous': ready['new_file_id']}
            assert after['anonymization']['stale']
            # An unbound draft file is preserved on disk, but no longer accessible via the file API.
            old = next(runtime.storage_root.rglob(files['anonymous']))
            assert old.read_bytes() == raw
            assert (await client.get('/api/v1/files/'+files['anonymous']+'/content', headers=auth(student))).status_code == 404
            pdf = await client.get('/api/v1/files/'+ready['new_file_id']+'/content', headers=auth(student))
            assert pdf.status_code == 200
            pages = PdfReader(BytesIO(pdf.content)).pages
            assert len(pages) == 2 and all(term not in p.extract_text() for p in pages)
            assert (await check(ready['new_file_id']))['auto_conclusion'] == 'PASS'
