"""E01: published content is a versioned record, not a live summary projection."""
import pytest
from uuid import UUID
from sqlalchemy import select, text

from app.modules.result.models import ResultSummary
from tests.helpers import auth
from tests.test_dispatch_result_integrity import submitted
from tests.test_file_concurrency import independent_sessions


PUBLIC_ITEM_KEYS = {'alias', 'total', 'scores', 'recommendation', 'overall_comment', 'issues', 'revision_advice'}
REVISED_ADVICE = '请补充样本规模的对照表'


def public_item(data, advice, *, school=False):
    assert data['snapshot_schema_version'] == 2
    item, = data['items']
    assert set(item) == PUBLIC_ITEM_KEYS | ({'check_summary'} if school else set())
    assert item['alias'] == 'E-001' and item['revision_advice'] == advice
    for private in ('expert.zhou', '周明远', '专家私有申请理由', '学校私有核对理由', '不公开的分项意见', '私有优点'):
        assert private not in str(data)


@pytest.mark.asyncio
async def test_published_snapshot_survives_current_summary_change(independent_sessions):
    sessions, client = independent_sessions
    student, school, _, thesis, _ = await submitted(client, sessions)
    pdf_url = f"/api/v1/school-review/theses/{thesis['id']}/published-review.pdf"
    pending = await client.get(pdf_url, headers=auth(school))
    assert pending.status_code == 404
    assert (await client.get(pdf_url, headers=auth(student))).status_code == 403
    reply = await client.post(
        f"/api/v1/school-review/theses/{thesis['id']}:publish",
        headers=auth(school), json={'version': thesis['version']})
    assert reply.status_code == 200, reply.text
    url = f"/api/v1/my/theses/{thesis['id']}/published-result"
    before = await client.get(url, headers=auth(student))
    assert before.status_code == 200, before.text
    async with sessions() as session:
        summary = (await session.execute(select(ResultSummary))).scalar_one()
        summary.total = 70
        await session.commit()
    queue = await client.get('/api/v1/school-review/result-queue', headers=auth(school))
    row, = queue.json()['data']
    assert row['quality']['total'] == before.json()['data']['total']
    assert row['quality']['outcome'] == before.json()['data']['outcome']['code']
    pdf = await client.get(pdf_url, headers=auth(school))
    assert pdf.status_code == 200
    assert f"总分：{before.json()['data']['total']}" in pdf_text(pdf, thesis['id'], 1)
    after = await client.get(url, headers=auth(student))
    assert after.status_code == 200, after.text
    assert after.json()['data'] == before.json()['data']


@pytest.mark.asyncio
async def test_publication_contains_bound_immutable_snapshot(independent_sessions):
    sessions, client = independent_sessions
    _, school, _, thesis, _ = await submitted(client, sessions)
    reply = await client.post(
        f"/api/v1/school-review/theses/{thesis['id']}:publish",
        headers=auth(school), json={'version': thesis['version']})
    assert reply.status_code == 200, reply.text
    async with sessions() as session:
        columns = (await session.execute(text("""SELECT column_name
            FROM information_schema.columns WHERE table_schema=current_schema()
            AND table_name='result_publications'"""))).scalars().all()
        assert {'snapshot', 'publication_no', 'replaces_id'} <= set(columns)
        publication = (await session.execute(text(
            'SELECT snapshot,publication_no,replaces_id FROM result_publications'))).one()
        assert publication.publication_no == 1
        assert publication.replaces_id is None
        public_item(publication.snapshot, '补充对照')
        assert publication.snapshot['thesis_id'] == thesis['id']
        assert publication.snapshot['thesis_version_id'] == thesis['current_version']['id']
        assert publication.snapshot['base_result_id']
        assert publication.snapshot['revision_id'] is None
        assert len(publication.snapshot['items']) == 1


def pdf_text(response, thesis_id, publication_no):
    from io import BytesIO
    from pypdf import PdfReader
    assert response.headers['content-type'] == 'application/pdf'
    assert response.headers['cache-control'] == 'no-store'
    doc = PdfReader(BytesIO(response.content))
    result = ''.join(page.extract_text() for page in doc.pages)
    reference = thesis_id[:8]
    assert f'论文编号：{reference}' in result.splitlines()
    assert response.headers['content-disposition'] == f'attachment; filename="review-{reference}-v{publication_no}.pdf"'
    for private in ('周明远', 'expert.zhou', '专家私有申请理由', '学校私有核对理由','不公开的分项意见','私有优点'):
        assert private not in result + str(doc.metadata) + response.headers['content-disposition']
    for dimension in ('选题价值','文献与理论基础','研究方法','创新性','写作与学术规范','研究成果与工作量'):
        assert dimension in result
    return result


@pytest.mark.asyncio
async def test_correction_requires_school_activation_with_real_rls():
    from httpx import ASGITransport, AsyncClient
    from sqlalchemy import text
    from app.db.rls_context import bind_candidate_identity, verified_access_claims
    from scripts.acceptance_server import acceptance_environment
    from tests.helpers import login
    from tests.test_review import VALID_DRAFT

    async with acceptance_environment('published') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            accounts = {name: await login(client, name, runtime.seed_password)
                        for name in ('expert.zhou', 'school.wang', 'platform.chen', 'student.lin')}
            expert, school, platform, student = (accounts[name] for name in accounts)
            supervisor = await login(client, 'supervisor.zhao', runtime.seed_password)
            task = runtime.task_id
            listing = await client.get(f'/api/v1/expert-tasks/{task}/corrections', headers=auth(expert))
            assert listing.status_code == 200, listing.text
            assert listing.json()['data']['requests'] == []
            base = listing.json()['data']['base_result_id']
            requested = await client.post(f'/api/v1/expert-tasks/{task}/corrections',
                headers=auth(expert, 'correction-request'),
                json={'base_result_id': base, 'base_revision_id': None, 'reason': '专家私有申请理由'})
            assert requested.status_code == 200, requested.text
            item = requested.json()['data']
            rid = item['id']
            approved = await client.post(f'/api/v1/platform-review/corrections/{rid}:decide',
                headers=auth(platform, 'correction-approve'),
                json={'version': item['version'], 'decision': 'APPROVE', 'reason': '批准核对'})
            assert approved.status_code == 200, approved.text
            tasks = (await client.get('/api/v1/expert/tasks', headers=auth(expert))).json()['data']
            assert [row['id'] for row in tasks if row['correction_required']] == [str(task)]
            assert '专家私有申请理由' not in str(tasks)
            partial = {**VALID_DRAFT, 'topicValue': 0, 'innovation': None}
            draft = await client.put(f'/api/v1/expert-corrections/{rid}/draft',
                headers=auth(expert, 'partial-draft'),
                json={'version': approved.json()['data']['version'], 'payload': partial})
            assert draft.status_code == 200, draft.text
            saved = draft.json()['data']
            assert saved['draft_payload']['topicValue'] == 0 and saved['draft_payload']['innovation'] is None
            blocked = await client.post(f'/api/v1/expert-corrections/{rid}:submit',
                headers=auth(expert, 'incomplete'), json={'version': saved['version'], 'payload': partial})
            assert blocked.status_code == 422
            corrected = await client.post(f'/api/v1/expert-corrections/{rid}:submit',
                headers=auth(expert, 'correction-submit'),
                json={'version': saved['version'],
                      'payload': {**VALID_DRAFT, 'topicValue': 15, 'literatureTheory': 15, 'methodology': 20,
                                  'revisionAdvice': REVISED_ADVICE, 'strengths': '私有优点', 'evaluations': {'topicValue':'不公开的分项意见'}}})
            assert corrected.status_code == 200, corrected.text
            tasks = (await client.get('/api/v1/expert/tasks', headers=auth(expert))).json()['data']
            assert not any(row['correction_required'] for row in tasks)
            url = f'/api/v1/my/theses/{runtime.thesis_id}/published-result'
            before = await client.get(url, headers=auth(student))
            batch = (await client.get(f'/api/v1/school-review/theses/{runtime.thesis_id}',headers=auth(school))).json()['data']['review_batch']['id']
            closeout_url = f'/api/v1/school-admin/batches/{batch}/closeout'
            work = (await client.get(closeout_url, headers=auth(school))).json()['data']
            assert [row['id'] for row in work['corrections']] == [rid]
            assert work['unpublished'] == []
            pdf_url = f'/api/v1/school-review/theses/{runtime.thesis_id}/published-review.pdf'
            exported = await client.get(pdf_url, headers=auth(school))
            assert exported.status_code == 200
            document = pdf_text(exported, runtime.thesis_id, 1)
            assert '总分：80' in document and '发布版本：1' in document
            assert before.json()['data']['publication_no'] == 1
            assert before.json()['data']['published_at']
            public_item(before.json()['data'], '补充对照')
            public_item((await client.get(url, headers=auth(supervisor))).json()['data'], '补充对照')
            assert '补充对照' in document and REVISED_ADVICE not in document
            assert before.json()['data']['total'] == 80
            assert before.json()['data'].get('correction_pending') is True
            async def queue_quality():
                response = await client.get('/api/v1/school-review/result-queue', headers=auth(school))
                assert response.status_code == 200, response.text
                paper, = response.json()['data']
                return paper['quality']

            assert await queue_quality() == {'total': 80, 'outcome': 'PASS', 'check_codes': []}
            async def student_list_publication():
                listing = await client.get('/api/v1/theses', headers=auth(student))
                row = next(t for t in listing.json()['data'] if t['id'] == str(runtime.thesis_id))
                assert '私有' not in listing.text and REVISED_ADVICE not in listing.text
                return row.get('publication')

            assert await student_list_publication() == {'publication_no': 1, 'correction_pending': True}
            async with runtime.session_factory() as session:
                await bind_candidate_identity(session, verified_access_claims(school['access_token']))
                assert await session.scalar(text("SELECT count(*) FROM review_correction_notes WHERE note_kind='EXPERT_REQUEST'")) == 0
            # A direct SQL writer must not commit a half-activation without publication.
            from sqlalchemy.exc import DBAPIError
            async with runtime.session_factory() as session:
                await bind_candidate_identity(session, verified_access_claims(school['access_token']))
                await session.execute(text("""UPDATE result_summaries s SET total=v.total,
                    effective_revision_id=v.id, version=s.version+1
                    FROM review_result_revisions v WHERE v.request_id=:request AND s.round_id=v.round_id"""),
                    {'request': UUID(rid)})
                with pytest.raises(DBAPIError) as denied_commit:
                    await session.commit()
                assert denied_commit.value.orig.sqlstate in {'42501', '23514'}
                await session.rollback()
            import asyncio
            activation_body = {'version': corrected.json()['data']['version'], 'reason': '学校私有核对理由'}
            competing_keys = ['correction-activate', 'correction-activate-competing']
            attempts = await asyncio.gather(*(client.post(
                f'/api/v1/school-review/corrections/{rid}:activate',
                headers=auth(school, key), json=activation_body) for key in competing_keys))
            assert sorted(response.status_code for response in attempts) == [200, 409]
            winning_index = next(i for i, response in enumerate(attempts) if response.status_code == 200)
            activated = attempts[winning_index]
            winning_key = competing_keys[winning_index]
            async with runtime.session_factory() as session:
                await bind_candidate_identity(session, verified_access_claims(school['access_token']))
                assert await session.scalar(text('SELECT count(*) FROM result_publications')) == 2
            after = await client.get(url, headers=auth(student))
            assert not (await client.get(closeout_url, headers=auth(school))).json()['data']['corrections']
            pdf_url = f'/api/v1/school-review/theses/{runtime.thesis_id}/published-review.pdf'
            exported = await client.get(pdf_url, headers=auth(school))
            assert exported.status_code == 200
            document = pdf_text(exported, runtime.thesis_id, 2)
            assert '总分：90' in document and '发布版本：2' in document
            assert after.json()['data']['publication_no'] == 2
            objections_url = f'/api/v1/my/theses/{runtime.thesis_id}/objections'
            for fields in ({'expected_publication_no': 1}, {}):
                stale = await client.post(objections_url, headers=auth(student, 'obj-old'),
                                          json={'reason': '对第一版提出复核', **fields})
                assert stale.status_code == 409 and stale.json()['code'] == 'VERSION_CONFLICT'
            assert (await client.get(objections_url, headers=auth(student))).json()['data'] == []
            current = await client.post(objections_url, headers=auth(student, 'obj-new'),
                                        json={'reason': '第二版细目核实', 'expected_publication_no': 2})
            assert current.status_code == 200, current.text
            assert current.json()['data']['publication_no'] == 2
            school_list = await client.get('/api/v1/school-review/objections', headers=auth(school))
            assert school_list.json()['data'][0]['publication_no'] == 2
            assert school_list.json()['data'][0]['current_publication_no'] == 2
            from sqlalchemy.exc import DBAPIError
            async with runtime.session_factory() as session:
                await bind_candidate_identity(session, verified_access_claims(school['access_token']))
                with pytest.raises(DBAPIError, match='objection publication is immutable'):
                    await session.execute(text('UPDATE objections SET publication_no=1 WHERE id=:id'),
                                          {'id': current.json()['data']['id']})
            from tests.test_rule_snapshot_migration import migrate
            down = migrate(runtime.schema, 'downgrade', '0034_public_revision_advice')
            assert down.returncode != 0 and 'would discard objection publication numbers' in down.stderr
            assert after.json()['data']['published_at'] > before.json()['data']['published_at']
            public_item(after.json()['data'], REVISED_ADVICE)
            public_item((await client.get(url, headers=auth(supervisor))).json()['data'], REVISED_ADVICE)
            assert REVISED_ADVICE in document
            async with runtime.session_factory() as session:
                await bind_candidate_identity(session, verified_access_claims(school['access_token']))
                first, second = (await session.execute(text('SELECT snapshot FROM result_publications ORDER BY publication_no'))).scalars().all()
                public_item(first, '补充对照')
                public_item(second, REVISED_ADVICE)
            assert after.json()['data']['total'] == 90
            assert await queue_quality() == {'total': 90, 'outcome': 'PASS', 'check_codes': []}
            assert after.json()['data'].get('correction_pending') is False
            assert await student_list_publication() == {'publication_no': 2, 'correction_pending': False}
            effective = await client.get(f'/api/v1/expert/tasks/{task}/result', headers=auth(expert))
            assert effective.json()['data']['topicValue'] == 15
            async with runtime.session_factory() as session:
                await bind_candidate_identity(session, verified_access_claims(expert['access_token']))
                assert await session.scalar(text("SELECT count(*) FROM review_correction_notes WHERE note_kind='SCHOOL_DECISION'")) == 0
                assert await session.scalar(text('SELECT status FROM expert_tasks')) == 'SUBMITTED'
            replay = await client.post(f'/api/v1/school-review/corrections/{rid}:activate',
                headers=auth(school, winning_key), json=activation_body)
            assert replay.status_code == 200
            assert replay.json()['data'] == activated.json()['data']
            mismatch = await client.post(f'/api/v1/school-review/corrections/{rid}:activate',
                headers=auth(school, winning_key), json={**activation_body, 'reason': '不同载荷'})
            assert mismatch.status_code == 409
            assert mismatch.json()['code'] == 'IDEMPOTENCY_CONFLICT'
            assert before.json()['data']['base_result_id'] == base
            assert before.json()['data']['effective_revision_id'] is None
            assert after.json()['data']['base_result_id'] == base
            assert after.json()['data']['effective_revision_id'] == activated.json()['data']['revision']['id']
            school_result = await client.get(f'/api/v1/school-review/theses/{runtime.thesis_id}/results',
                headers=auth(school))
            for key in ('publication_no', 'published_at'):
                assert school_result.json()['data'][key] == after.json()['data'][key]
            public_item(school_result.json()['data'], REVISED_ADVICE, school=True)
            assert school_result.json()['data']['base_result_id'] == base
            assert school_result.json()['data']['effective_revision_id'] == after.json()['data']['effective_revision_id']

            # A later correction compares against the last effective revision, not the original result.
            requested = await client.post(f'/api/v1/expert-tasks/{task}/corrections',
                headers=auth(expert, 'next-request'), json={'base_result_id': base,
                    'base_revision_id': after.json()['data']['effective_revision_id'], 'reason': '再次核对分项'})
            assert requested.status_code == 200, requested.text
            next_id = requested.json()['data']['id']
            approved = await client.post(f'/api/v1/platform-review/corrections/{next_id}:decide',
                headers=auth(platform, 'next-approve'), json={'version': 1, 'decision': 'APPROVE', 'reason': '继续核对'})
            assert approved.status_code == 200, approved.text
            resubmitted = await client.post(f'/api/v1/expert-corrections/{next_id}:submit',
                headers=auth(expert, 'next-submit'), json={'version': 2, 'payload': VALID_DRAFT})
            assert resubmitted.status_code == 200, resubmitted.text
            history = await client.get('/api/v1/school-review/corrections', headers=auth(school))
            assert history.status_code == 200, history.text
            latest, original = history.json()['data']
            assert [latest['id'], original['id']] == [next_id, rid]
            assert latest['before']['total'] == original['revision']['total'] == 90
            assert latest['revision']['total'] == original['before']['total'] == 80
            assert latest['notes'] == []
            assert [note['kind'] for note in original['notes']] == ['SCHOOL_DECISION']
            assert 'draft_payload' not in latest
            assert (await client.get(url, headers=auth(student))).json()['data']['total'] == 90

            # The objection stays bound to publication 2 after publication 3 goes live.
            activated_again = await client.post(f'/api/v1/school-review/corrections/{next_id}:activate',
                headers=auth(school, 'next-activate'),
                json={'version': resubmitted.json()['data']['version'], 'reason': '复核完毕'})
            assert activated_again.status_code == 200, activated_again.text
            assert (await client.get(url, headers=auth(student))).json()['data']['publication_no'] == 3
            oid = current.json()['data']['id']
            source = f'/api/v1/school-review/objections/{oid}/publication'
            bound = await client.get(source, headers=auth(school))
            assert bound.status_code == 200, bound.text
            expected = {k: after.json()['data'][k] for k in (
                'thesis_id', 'publication_no', 'published_at', 'total', 'items', 'rule_snapshot', 'outcome')}
            assert bound.json()['data'] == {'objection_id': oid, **expected}
            for actor in (student, supervisor, expert, platform):
                assert (await client.get(source, headers=auth(actor))).status_code == 403


@pytest.mark.asyncio
@pytest.mark.parametrize('damage', [False, True])
async def test_publication_migration_backfills_or_atomically_rejects(damage):
    from sqlalchemy import create_engine
    from tests.conftest import _test_url
    from tests.legacy_rls_fixture import legacy_accepted_0015
    from tests.test_rule_snapshot_migration import migrate, legacy_result

    async with legacy_accepted_0015() as old:
        engine = create_engine(_test_url().replace('+asyncpg', '+psycopg'),
                               connect_args={'options': f'-c search_path={old.schema}'})
        try:
            with engine.begin() as conn:
                legacy_result(conn, old.task_id)
            result = migrate(old.schema, 'upgrade', '0020_official_catalogs', old.roles)
            assert result.returncode == 0, result.stderr
            with engine.begin() as conn:
                if damage:
                    conn.execute(text('UPDATE result_summaries SET total=70'))
            result = migrate(old.schema, 'upgrade', '0021_publication_snapshots', old.roles)
            if damage:
                assert result.returncode != 0 and '0021 preflight' in result.stderr
                with engine.connect() as conn:
                    assert conn.scalar(text('SELECT version_num FROM alembic_version')) == '0020_official_catalogs'
                    assert not conn.scalar(text("SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='result_publications' AND column_name='snapshot')"))
            else:
                assert result.returncode == 0, result.stderr
                with engine.connect() as conn:
                    snapshot = conn.scalar(text('SELECT snapshot FROM result_publications'))
                    assert snapshot['total'] == 100
                    assert snapshot['thesis_id'] == old.thesis_id
                    assert snapshot['items'][0]['overall_comment'] == 'legacy'
                down = migrate(old.schema, 'downgrade', '0020_official_catalogs', old.roles)
                assert down.returncode != 0 and 'requires empty publications' in down.stderr
            with engine.connect() as conn:
                assert conn.scalar(text("SELECT bool_and(relforcerowsecurity) FROM pg_class WHERE relnamespace=to_regnamespace(current_schema()) AND relname IN ('result_publications','result_summaries')")) is True
        finally:
            engine.dispose()


@pytest.mark.asyncio
async def test_unfinished_private_request_blocks_first_publication():
    from httpx import ASGITransport, AsyncClient
    from scripts.acceptance_server import acceptance_environment
    from tests.helpers import login
    from tests.test_review import VALID_DRAFT

    async with acceptance_environment('accepted') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            expert = await login(client, 'expert.zhou', runtime.seed_password)
            school = await login(client, 'school.wang', runtime.seed_password)
            submitted = await client.post(f'/api/v1/expert/tasks/{runtime.task_id}:submit-final',
                                          headers=auth(expert), json=VALID_DRAFT)
            assert submitted.status_code == 200, submitted.text
            listing = await client.get(f'/api/v1/expert-tasks/{runtime.task_id}/corrections', headers=auth(expert))
            requested = await client.post(f'/api/v1/expert-tasks/{runtime.task_id}/corrections',
                headers=auth(expert, 'before-publish'), json={
                    'base_result_id': listing.json()['data']['base_result_id'],
                    'base_revision_id': None, 'reason': '尚未处理的私有理由'})
            assert requested.status_code == 200, requested.text
            current = await client.get(f'/api/v1/school-review/theses/{runtime.thesis_id}/results', headers=auth(school))
            published = await client.post(f'/api/v1/school-review/theses/{runtime.thesis_id}:publish',
                headers=auth(school), json={'version': current.json()['data']['version']})
            assert published.status_code == 409, published.text


@pytest.mark.asyncio
async def test_concurrent_requests_have_one_open_record_and_private_rows_stay_hidden():
    import asyncio
    from httpx import ASGITransport, AsyncClient
    from app.db.rls_context import bind_candidate_identity, verified_access_claims
    from scripts.acceptance_server import acceptance_environment
    from tests.helpers import login

    async with acceptance_environment('published') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            expert = await login(client, 'expert.zhou', runtime.seed_password)
            url = f'/api/v1/expert-tasks/{runtime.task_id}/corrections'
            listing = (await client.get(url, headers=auth(expert))).json()['data']
            body = {'base_result_id': listing['base_result_id'], 'base_revision_id': None, 'reason': '私有申请'}
            replies = await asyncio.gather(*[client.post(url, headers=auth(expert, f'compete-{n}'), json=body) for n in range(2)])
            assert sorted(r.status_code for r in replies) == [200, 409]
            request = next(r for r in replies if r.status_code == 200).json()['data']
            for name in ('school.wang', 'student.lin', 'other.student', 'expert.qian', 'admin.system'):
                user = await login(client, name, runtime.seed_password)
                async with runtime.session_factory() as session:
                    await bind_candidate_identity(session, verified_access_claims(user['access_token']))
                    for table in ('review_correction_requests', 'review_correction_notes', 'review_result_revisions'):
                        assert await session.scalar(text(f'SELECT count(*) FROM {table}')) == 0
                if name == 'expert.qian':
                    denied = await client.post(f"/api/v1/corrections/{request['id']}:cancel",
                        headers=auth(user, 'not-owner'), json={'version': request['version']})
                    assert denied.status_code == 404
            cancelled = await client.post(f"/api/v1/corrections/{request['id']}:cancel",
                headers=auth(expert, 'cancel-own'), json={'version': request['version']})
            assert cancelled.status_code == 200, cancelled.text
            assert cancelled.json()['data']['status'] == 'CANCELLED'
            again = await client.post(url, headers=auth(expert, 'new-after-cancel'), json=body)
            assert again.status_code == 200, again.text


@pytest.mark.asyncio
@pytest.mark.parametrize('damage', ['snapshot', 'chain'])
async def test_school_cannot_forge_a_publication_with_direct_sql(damage):
    from sqlalchemy.exc import DBAPIError
    from httpx import ASGITransport, AsyncClient
    from scripts.acceptance_server import acceptance_environment
    from app.db.rls_context import bind_candidate_identity, verified_access_claims
    from tests.helpers import login
    async with acceptance_environment('published') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            school = await login(client, 'school.wang', runtime.seed_password)
            async with runtime.session_factory() as session:
                await bind_candidate_identity(session, verified_access_claims(school['access_token']))
                expression = "jsonb_set(snapshot,'{total}','99')" if damage == 'snapshot' else 'snapshot'
                with pytest.raises(DBAPIError) as denied:
                    await session.execute(text(f'''INSERT INTO result_publications
                        (id,summary_id,published_by,published_at,snapshot,publication_no,replaces_id)
                        SELECT gen_random_uuid(),summary_id,app_actor_id(),now(),{expression},4,id
                        FROM result_publications'''))
                assert denied.value.orig.sqlstate in {'42501', '23514'}
                await session.rollback()


@pytest.mark.asyncio
async def test_recovery_manifest_tracks_immutable_result_content():
    from scripts.acceptance_server import acceptance_environment
    from scripts.recovery_drill import OwnedResources, _database_snapshot
    async with acceptance_environment('published') as runtime:
        snapshot = _database_snapshot(OwnedResources.capture(runtime))
        for table in ('result_publications', 'review_correction_requests', 'review_correction_notes', 'review_result_revisions'):
            assert len(snapshot['tables'][table].get('content_sha256', '')) == 64


@pytest.mark.asyncio
async def test_confirmed_correction_survives_owned_restore():
    from tempfile import TemporaryDirectory
    from pathlib import Path
    from httpx import ASGITransport, AsyncClient
    from scripts.acceptance_server import acceptance_environment
    from scripts.recovery_drill import OwnedResources, backup_owned_resources, restore_owned_resources
    from tests.helpers import login
    from tests.test_review import VALID_DRAFT
    from app.db.rls_context import bind_candidate_identity, verified_access_claims
    owned = None
    def guard(stage):
        if owned is not None:
            owned.assert_cleanup_stage(stage)
    async with acceptance_environment('published', cleanup_guard=guard, strict_cleanup=True) as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            expert = await login(client, 'expert.zhou', runtime.seed_password)
            platform = await login(client, 'platform.chen', runtime.seed_password)
            school = await login(client, 'school.wang', runtime.seed_password)
            listing = (await client.get(f'/api/v1/expert-tasks/{runtime.task_id}/corrections', headers=auth(expert))).json()['data']
            response = await client.post(f'/api/v1/expert-tasks/{runtime.task_id}/corrections', headers=auth(expert, 'restore-request'),
                json={'base_result_id': listing['base_result_id'], 'base_revision_id': None, 'reason': '核对录入'})
            assert response.status_code == 200, response.text
            row = response.json()['data']
            for path, actor, body in [
                (f"/api/v1/platform-review/corrections/{row['id']}:decide", platform, {'decision': 'APPROVE', 'reason': '批准更正'}),
                (f"/api/v1/expert-corrections/{row['id']}:submit", expert, {'payload': {**VALID_DRAFT, 'topicValue': 15, 'literatureTheory': 15, 'methodology': 20}}),
                (f"/api/v1/school-review/corrections/{row['id']}:activate", school, {'reason': '确认并保留版本'}),
            ]:
                response = await client.post(path, headers=auth(actor, path), json={**body, 'version': row['version']})
                assert response.status_code == 200, response.text
                row = response.json()['data']
            owned = OwnedResources.capture(runtime)
            with TemporaryDirectory(prefix='paper-review-correction-restore-') as directory:
                archive = Path(directory)
                manifest = backup_owned_resources(owned, archive)
                assert manifest['tables']['review_result_revisions']['count'] == 1
                assert manifest['tables']['result_publications']['count'] == 2
                await runtime.engine.dispose()
                await runtime.auth_engine.dispose()
                restore_owned_resources(owned, manifest, archive)
                student = await login(client, 'student.lin', runtime.seed_password)
                result = await client.get(f'/api/v1/my/theses/{runtime.thesis_id}/published-result', headers=auth(student))
                assert result.status_code == 200, result.text
                assert result.json()['data']['total'] == 90
                async with runtime.session_factory() as session:
                    await bind_candidate_identity(session, verified_access_claims(school['access_token']))
                    snapshots = (await session.execute(text('SELECT snapshot FROM result_publications ORDER BY publication_no'))).scalars().all()
                    assert [s['total'] for s in snapshots] == [80, 90]


@pytest.mark.asyncio
async def test_correction_does_not_deadlock_with_existing_submit_idempotency_order():
    import asyncio
    from httpx import ASGITransport, AsyncClient
    from app.modules.audit import service as audit
    from app.modules.auth.deps import CurrentUser
    from app.modules.dispatch.service import get_task_for_expert
    from app.modules.review import correction_service
    from app.db.rls_context import bind_candidate_identity, verified_access_claims
    from app.modules.thesis.models import Thesis
    from app.core.exceptions import AppError
    from scripts.acceptance_server import acceptance_environment
    from tests.helpers import login
    from tests.test_file_concurrency import wait_for_db_lock

    async with acceptance_environment('published') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            tokens = await login(client, 'expert.zhou', runtime.seed_password)
            user = CurrentUser(id=UUID(tokens['user']['id']), role='expert', tenant_id=None, data_scope={})
            listing = (await client.get(f'/api/v1/expert-tasks/{runtime.task_id}/corrections', headers=auth(tokens))).json()['data']
            body = {'base_result_id': listing['base_result_id'], 'base_revision_id': None, 'reason': '同键并发测试'}
            async with runtime.session_factory() as old, runtime.session_factory() as new:
                for session in (old, new):
                    await bind_candidate_identity(session, verified_access_claims(tokens['access_token']))
                await new.execute(select(Thesis).where(Thesis.id == UUID(runtime.thesis_id)).with_for_update())
                await audit.replay(old, user, 'shared-key', 'submit-final', {})
                pid = await old.scalar(text('SELECT pg_backend_pid()'))
                waiting = asyncio.create_task(get_task_for_expert(old, user, UUID(runtime.task_id), for_update=True))
                try:
                    await wait_for_db_lock(runtime.session_factory, pid)
                    with pytest.raises(AppError) as conflict:
                        await asyncio.wait_for(correction_service.command(new, user, 'request', UUID(runtime.task_id), body, 'shared-key', None), 5)
                    assert conflict.value.http_status == 409
                finally:
                    await new.rollback()
                    await asyncio.gather(waiting, return_exceptions=True)
                    await old.rollback()


@pytest.mark.asyncio
async def test_pending_projection_cannot_be_shadowed_by_temporary_table():
    from httpx import ASGITransport, AsyncClient
    from scripts.acceptance_server import acceptance_environment
    from tests.helpers import login
    from app.db.rls_context import bind_candidate_identity, verified_access_claims
    async with acceptance_environment('published') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            expert = await login(client, 'expert.zhou', runtime.seed_password)
            school = await login(client, 'school.wang', runtime.seed_password)
            path = f'/api/v1/expert-tasks/{runtime.task_id}/corrections'
            base = (await client.get(path, headers=auth(expert))).json()['data']['base_result_id']
            response = await client.post(path, headers=auth(expert, 'temporary-shadow'),
                json={'base_result_id': base, 'base_revision_id': None, 'reason': '真实未结申请'})
            assert response.status_code == 200, response.text
            async with runtime.session_factory() as session:
                await bind_candidate_identity(session, verified_access_claims(school['access_token']))
                await session.execute(text('CREATE TEMP TABLE review_correction_requests(round_id uuid, tenant_id uuid, status text) ON COMMIT DROP'))
                await session.execute(text('GRANT SELECT ON pg_temp.review_correction_requests TO PUBLIC'))
                assert await session.scalar(text('SELECT has_open_review_correction(round_id) FROM result_summaries')) is True


@pytest.mark.asyncio
@pytest.mark.parametrize('stage', ['REQUESTED', 'APPROVED', 'AWAITING_SCHOOL'])
async def test_terminated_round_keeps_correction_history_without_pending_work(stage):
    from httpx import ASGITransport, AsyncClient
    from scripts.acceptance_server import acceptance_environment
    from tests.helpers import login
    from tests.test_review import VALID_DRAFT

    async with acceptance_environment('accepted') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            expert, platform, school = [await login(client, name, runtime.seed_password)
                for name in ('expert.zhou', 'platform.chen', 'school.wang')]

            async def get(path, actor):
                reply = await client.get('/api/v1/' + path, headers=auth(actor))
                assert reply.status_code == 200, reply.text
                return reply.json()['data']

            async def post(path, actor, body):
                reply = await client.post('/api/v1/' + path, headers=auth(actor, path), json=body)
                assert reply.status_code == 200, reply.text
                return reply.json()['data']

            task = runtime.task_id
            await post(f'expert/tasks/{task}:submit-final', expert, VALID_DRAFT)
            path = f'expert-tasks/{task}/corrections'
            base = await get(path, expert)
            row = await post(path, expert, dict(base_result_id=base['base_result_id'], base_revision_id=None,
                                                reason='仅专家和平台可见的申请'))
            rid = row['id']
            if stage != 'REQUESTED':
                row = await post(f'platform-review/corrections/{rid}:decide', platform,
                                 dict(version=row['version'], decision='APPROVE', reason='请核对'))
            if stage == 'AWAITING_SCHOOL':
                row = await post(f'expert-corrections/{rid}:submit', expert, dict(
                    version=row['version'], payload={**VALID_DRAFT, 'revisionAdvice': REVISED_ADVICE}))
            assert row['status'] == stage
            thesis_url = f'school-review/theses/{runtime.thesis_id}'
            paper = await get(thesis_url, school)
            closeout = f"school-admin/batches/{paper['review_batch']['id']}/closeout"
            assert bool((await get(closeout, school))['corrections']) == (stage == 'AWAITING_SCHOOL')
            assert (await get('expert/tasks', expert))[0]['correction_required'] == (stage == 'APPROVED')
            await post(thesis_url + ':terminate', school, dict(version=paper['version'], reason='停止本次送审'))
            assert (await get(closeout, school))['corrections'] == []
            assert not (await get('expert/tasks', expert))[0]['correction_required']
            assert (await get(thesis_url + '/results', school))['correction_state'] is None
            history, = await get('platform-review/corrections', platform)
            assert history['id'] == rid and history['status'] == stage and history['round_closed']
            context = await get(path, expert)
            assert context['round_closed'] and context['requests'][0]['id'] == rid
            if stage == 'AWAITING_SCHOOL':
                school_history, = await get('school-review/corrections', school)
                assert school_history['round_closed'] and '仅专家和平台可见的申请' not in str(school_history)
                reply = await client.post(f'/api/v1/school-review/corrections/{rid}:activate',
                    headers=auth(school, 'stale-activation'), json=dict(version=row['version'], reason='旧页确认'))
                assert reply.status_code == 409


@pytest.mark.asyncio
@pytest.mark.parametrize('ending', ['platform_reject', 'school_reject', 'activate_before_publish'])
async def test_correction_terminal_paths_preserve_expected_publication(ending, monkeypatch):
    from httpx import ASGITransport, AsyncClient
    from scripts.acceptance_server import acceptance_environment
    from tests.helpers import login
    from tests.test_review import VALID_DRAFT

    scenario = 'accepted' if ending == 'activate_before_publish' else 'published'
    async with acceptance_environment(scenario) as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            expert, platform, school, student = [await login(client, name, runtime.seed_password)
                for name in ('expert.zhou', 'platform.chen', 'school.wang', 'student.lin')]
            if ending == 'activate_before_publish':
                original = await client.post(f'/api/v1/expert/tasks/{runtime.task_id}:submit-final',
                    headers=auth(expert), json=VALID_DRAFT)
                assert original.status_code == 200, original.text
                school_url = f'/api/v1/school-review/theses/{runtime.thesis_id}/results'
                old = (await client.get(school_url, headers=auth(school))).json()['data']
                from datetime import timedelta
                from app.shared import time_scope

                future = time_scope.utc_now() + timedelta(days=420)
                monkeypatch.setattr(time_scope, 'utc_now', lambda: future)

                async def earlier_pending():
                    response = await client.get('/api/v1/school-review/result-queue?time_scope=past_year', headers=auth(school))
                    assert response.json()['data'] == []
                    return response.headers['X-Earlier-Pending']

                assert await earlier_pending() == '1'
            context = (await client.get(f'/api/v1/expert-tasks/{runtime.task_id}/corrections',
                headers=auth(expert))).json()['data']
            request_body = {'base_result_id': context['base_result_id'],
                            'base_revision_id': None, 'reason': '核对评分'}
            requested = await client.post(f'/api/v1/expert-tasks/{runtime.task_id}/corrections',
                headers=auth(expert, 'terminal-request'), json=request_body)
            assert requested.status_code == 200, requested.text
            row = requested.json()['data']
            rid = row['id']

            async def check_progress(state):
                progress = await client.get('/api/v1/school-review/progress', headers=auth(school))
                assert progress.status_code == 200, progress.text
                paper = next(p for p in progress.json()['data']['items'] if p['thesis_id'] == str(runtime.thesis_id))
                assert paper['correction_state'] == state
                assert paper['publication_no'] == (None if ending == 'activate_before_publish' else 1)
                assert '核对评分' not in progress.text and rid not in progress.text and 'expert_id' not in progress.text

            await check_progress('IN_PROGRESS')
            if ending == 'activate_before_publish':
                waiting = (await client.get(school_url, headers=auth(school))).json()['data']
                assert waiting['correction_state'] == 'IN_PROGRESS'
                assert '核对评分' not in str(waiting)
                assert await earlier_pending() == '0'
            decided = await client.post(f'/api/v1/platform-review/corrections/{rid}:decide',
                headers=auth(platform, 'terminal-decide'), json={'version': row['version'],
                    'decision': 'REJECT' if ending == 'platform_reject' else 'APPROVE', 'reason': '核对决定'})
            assert decided.status_code == 200, decided.text
            row = decided.json()['data']
            if ending != 'platform_reject':
                submitted = await client.post(f'/api/v1/expert-corrections/{rid}:submit',
                    headers=auth(expert, 'terminal-submit'), json={'version': row['version'],
                        'payload': {**VALID_DRAFT, 'topicValue': 15, 'literatureTheory': 15, 'methodology': 20, 'revisionAdvice': REVISED_ADVICE}})
                assert submitted.status_code == 200, submitted.text
                row = submitted.json()['data']
                await check_progress('AWAITING_SCHOOL')
                if ending == 'activate_before_publish':
                    queue = (await client.get('/api/v1/school-review/result-queue', headers=auth(school))).json()['data']
                    assert queue[0]['correction_state'] == 'AWAITING_SCHOOL'
                    assert await earlier_pending() == '1'
                    assert queue[0]['allowed_actions'] == []
                    assert (await client.get(school_url, headers=auth(school))).json()['data']['correction_state'] == 'AWAITING_SCHOOL'
                    url = '/api/v1/school-review/corrections'
                    for target, expected in [(runtime.thesis_id, [rid]), (runtime.task_id, [])]:
                        visible = await client.get(url, params={'thesis_id':target}, headers=auth(school))
                        assert visible.status_code == 200, visible.text
                        assert [record['id'] for record in visible.json()['data']] == expected
                        assert '核对评分' not in visible.text
                action = 'activate' if ending == 'activate_before_publish' else 'reject'
                confirmed = await client.post(f'/api/v1/school-review/corrections/{rid}:{action}',
                    headers=auth(school, 'terminal-school'),
                    json={'version': row['version'], 'reason': '学校核对决定'})
                assert confirmed.status_code == 200, confirmed.text
                row = confirmed.json()['data']
            expected_status = {'platform_reject': 'REJECTED', 'school_reject': 'SCHOOL_REJECTED',
                               'activate_before_publish': 'ACTIVATED'}[ending]
            assert row['status'] == expected_status
            await check_progress(None)
            if ending == 'activate_before_publish':
                current = await client.get(f'/api/v1/school-review/theses/{runtime.thesis_id}/results',
                    headers=auth(school))
                public_item(current.json()['data'], REVISED_ADVICE, school=True)
                stale = await client.post(f'/api/v1/school-review/theses/{runtime.thesis_id}:publish',
                    headers=auth(school, 'stale-before-activation'), json={'version':old['version']})
                assert stale.status_code == 409, stale.text
                assert stale.json()['code'] == 'VERSION_CONFLICT'
                assert current.json()['data']['correction_state'] is None
                published = await client.post(f'/api/v1/school-review/theses/{runtime.thesis_id}:publish',
                    headers=auth(school, 'terminal-publish'), json={'version': current.json()['data']['version']})
                assert published.status_code == 200, published.text
                replay = await client.post(f'/api/v1/school-review/theses/{runtime.thesis_id}:publish',
                    headers=auth(school, 'terminal-publish'), json={'version': current.json()['data']['version']})
                assert replay.json()['data'] == published.json()['data']
                late = await client.post(f'/api/v1/school-review/theses/{runtime.thesis_id}:publish',
                    headers=auth(school, 'other-window'), json={'version': old['version']})
                assert late.status_code == 409 and late.json()['code'] == 'VERSION_CONFLICT', late.text
            result = await client.get(f'/api/v1/my/theses/{runtime.thesis_id}/published-result', headers=auth(student))
            assert result.status_code == 200, result.text
            assert result.json()['data']['total'] == (90 if ending == 'activate_before_publish' else 80)
            public_item(result.json()['data'], REVISED_ADVICE if ending == 'activate_before_publish' else '补充对照')
            assert result.json()['data']['correction_pending'] is False
            if ending != 'activate_before_publish':
                again = await client.post(f'/api/v1/expert-tasks/{runtime.task_id}/corrections',
                    headers=auth(expert, 'terminal-new-request'), json=request_body)
                assert again.status_code == 200, again.text

                # A second request must not add per-record queries or expose private notes.
                from sqlalchemy import event
                statements = []
                def capture(conn, cursor, statement, params, context, many):
                    if statement.lstrip().upper().startswith('SELECT'):
                        statements.append(statement)
                engine = runtime.engine.sync_engine
                event.listen(engine, 'before_cursor_execute', capture)
                try:
                    listing = await client.get('/api/v1/platform-review/corrections', headers=auth(platform))
                finally:
                    event.remove(engine, 'before_cursor_execute', capture)
                assert listing.status_code == 200, listing.text
                records = listing.json()['data']
                assert [record['id'] for record in records] == [again.json()['data']['id'], rid]
                assert all('draft_payload' not in record and 'before' not in record for record in records)
                assert [note['kind'] for note in records[0]['notes']] == ['EXPERT_REQUEST']
                assert len(records[1]['notes']) == (2 if ending == 'platform_reject' else 3)
                for table in ('review_correction_notes', 'review_result_revisions', 'expert_tasks'):
                    assert sum(f'FROM {table}' in stmt for stmt in statements) == 1, table
                listing = await client.get('/api/v1/school-review/corrections', headers=auth(school))
                assert listing.status_code == 200, listing.text
                assert '核对评分' not in listing.text
                if ending == 'school_reject':
                    previous = next(r for r in listing.json()['data'] if r['id'] == rid)
                    assert previous['before']['total'] == 80
                    assert previous['revision']['total'] == 90


@pytest.mark.asyncio
async def test_legacy_publication_remains_exactly_as_released_after_guard_upgrade(monkeypatch):
    from httpx import ASGITransport, AsyncClient
    from app.db.rls_context import bind_candidate_identity, verified_access_claims
    from app.modules.result import service
    from scripts.acceptance_server import acceptance_environment
    from tests.helpers import login
    from tests.test_review import VALID_DRAFT
    from tests.test_rule_snapshot_migration import migrate

    async with acceptance_environment('accepted') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            school, expert, student, supervisor = [await login(client, name, runtime.seed_password)
                for name in ('school.wang','expert.zhou','student.lin','supervisor.zhao')]
            result = await client.post(f'/api/v1/expert/tasks/{runtime.task_id}:submit-final',
                                       headers=auth(expert), json=VALID_DRAFT)
            assert result.status_code == 200
            school_url = f'/api/v1/school-review/theses/{runtime.thesis_id}'
            preview = (await client.get(school_url+'/results', headers=auth(school))).json()['data']
            async with runtime.session_factory() as session:
                schema = await session.scalar(text('SELECT current_schema()'))
            down = migrate(schema, 'downgrade', '0033_abandoned_drafts')
            assert down.returncode == 0, down.stderr
            # Exercise the actual old INSERT guard and the old writer's precise shape.
            new_snapshot = service.publication_snapshot
            def old_writer(*args):
                snapshot = new_snapshot(*args)
                snapshot.pop('snapshot_schema_version', None)
                snapshot['items'][0].pop('revision_advice', None)
                return snapshot
            with monkeypatch.context() as patch:
                patch.setattr(service, 'publication_snapshot', old_writer)
                published = await client.post(school_url+':publish', headers=auth(school),
                                              json={'version': preview['version']})
                assert published.status_code == 200
            async def stored_bytes():
                async with runtime.session_factory() as session:
                    await bind_candidate_identity(session, verified_access_claims(school['access_token']))
                    return await session.scalar(text('SELECT snapshot::text FROM result_publications'))
            before = await stored_bytes()
            up = migrate(schema, 'upgrade', 'head')
            assert up.returncode == 0, up.stderr
            assert await stored_bytes() == before
            for actor, url in [(school, school_url+'/results'), *[(actor, f'/api/v1/my/theses/{runtime.thesis_id}/published-result') for actor in (student, supervisor)]]:
                data = (await client.get(url, headers=auth(actor))).json()['data']
                assert data['snapshot_schema_version'] == 1
                assert 'revision_advice' not in data['items'][0] and VALID_DRAFT['revisionAdvice'] not in str(data)
            document = pdf_text(await client.get(school_url+'/published-review.pdf', headers=auth(school)), runtime.thesis_id, 1)
            assert '该发布版本未收录修改建议' in document and VALID_DRAFT['revisionAdvice'] not in document


@pytest.mark.asyncio
async def test_first_publication_guard_rejects_forged_advice_and_extra_private_fields(monkeypatch):
    from httpx import ASGITransport, AsyncClient
    from sqlalchemy.exc import DBAPIError
    from app.db.rls_context import bind_candidate_identity, verified_access_claims
    from app.modules.auth.deps import CurrentUser
    from app.modules.result import service
    from scripts.acceptance_server import acceptance_environment
    from tests.helpers import login
    from tests.test_review import VALID_DRAFT

    async with acceptance_environment('accepted') as rt:
        async with AsyncClient(transport=ASGITransport(app=rt.app), base_url='http://test') as client:
            school, expert = [await login(client, n, rt.seed_password) for n in ('school.wang', 'expert.zhou')]
            submit = await client.post(f'/api/v1/expert/tasks/{rt.task_id}:submit-final', headers=auth(expert), json=VALID_DRAFT)
            assert submit.status_code == 200
            url = f'/api/v1/school-review/theses/{rt.thesis_id}'
            preview = (await client.get(url+'/results', headers=auth(school))).json()['data']
            public_item(preview, VALID_DRAFT['revisionAdvice'], school=True)
            claims = verified_access_claims(school['access_token'])
            user = CurrentUser(claims.user_id, claims.role, claims.tenant_id, {})
            writer = service.publication_snapshot
            for extra in [{'strengths':'私有优点'}, {'revision_advice':'伪造意见'}]:
                def forged(*args):
                    snapshot = writer(*args)
                    snapshot['items'][0].update(extra)
                    return snapshot
                with monkeypatch.context() as patch:
                    patch.setattr(service, 'publication_snapshot', forged)
                    async with rt.session_factory() as s:
                        await bind_candidate_identity(s, claims)
                        with pytest.raises(DBAPIError) as denied:
                            await service.publish(s, user, UUID(rt.thesis_id), preview['version'])
                        assert denied.value.orig.sqlstate == '42501'
                        assert 'snapshot does not match effective result' in str(denied.value.orig)
                        await s.rollback()
            published = await client.post(url+':publish', headers=auth(school), json={'version':preview['version']})
            assert published.status_code == 200
