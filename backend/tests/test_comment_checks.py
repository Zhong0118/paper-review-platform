from copy import deepcopy
import pytest
from app.modules.review.rules import pilot_rule_snapshot
from tests.test_review import VALID_DRAFT as BASE_DRAFT

# Keep an explicitly short fixture to exercise warnings regardless of the shared happy path.
VALID_DRAFT = {**BASE_DRAFT, "overallComment": "达到硕士答辩要求。", "issues": "实验偏少"}


def check(payload, dictionary=None):
    from app.modules.review.comment_checks import check_comment
    return check_comment(payload, pilot_rule_snapshot(), dictionary or {'version': 'test-v1', 'entries': []})


def long_payload():
    return {**VALID_DRAFT, 'overallComment': '本文研究问题明确，采用的方法基本适当，实验结果能够支持主要结论。建议作者进一步补充数据来源说明，并详细讨论研究结论的适用条件。',
            'issues': '现有实验仍缺少不同样本规模的对照分析，建议补充并说明局限性。'}


def test_short_comments_warn_without_changing_input():
    payload = deepcopy(VALID_DRAFT)
    original = deepcopy(payload)
    findings = check(payload)
    assert {f['code'] for f in findings} == {'SHORT_OVERALL', 'SHORT_ISSUES'}
    assert all(f['severity'] == 'WARN' for f in findings)
    assert payload == original


def test_normal_academic_criticism_and_empty_dictionary_do_not_warn():
    payload = long_payload()
    assert check(payload) == []
    assert check(payload) == check(dict(reversed(list(payload.items()))))


def test_unicode_offsets_and_dictionary_exceptions():
    payload = {**long_payload(), 'revisionAdvice': '😀甲测试错词乙。'}
    dictionary = {'version': 'test-v1', 'entries': [{'code': 'TEST_TYPO', 'category': 'typo',
        'pattern': '测试错词', 'suggestion': '测试正确词', 'exceptions': ['引用测试错词'], 'source': 'test only'}]}
    finding = next(f for f in check(payload, dictionary) if f['code'] == 'TEST_TYPO')
    assert (finding['field'], finding['start'], finding['end']) == ('revisionAdvice', 2, 6)
    assert payload['revisionAdvice'][finding['start']:finding['end']] == '测试错词'
    assert not check({**payload, 'revisionAdvice': '引用测试错词'}, dictionary)


def test_repetition_marks_second_sentence_at_original_offset():
    sentence = '该研究需要增加独立样本验证并补充统计检验的详细过程'
    payload = {**long_payload(), 'revisionAdvice': '😀。' + sentence + '。' + sentence + '。'}
    repeated = [f for f in check(payload) if f['code'] == 'REPEATED_SENTENCE']
    assert len(repeated) == 1
    assert payload['revisionAdvice'][repeated[0]['start']:repeated[0]['end']] == sentence


@pytest.mark.parametrize('text', ['不建议通过。', '并非不通过。', '引用：“不通过”。', '不能认定为不通过。'])
def test_negation_and_quotation_are_not_inferred_as_conclusion(text):
    assert not any(f['code'] == 'EXPLICIT_CONCLUSION_CONFLICT'
                   for f in check({**long_payload(), 'revisionAdvice': text}))


def test_standalone_explicit_conclusion_and_identity_candidates():
    payload = {**long_payload(), 'revisionAdvice': '不通过。请联系13800138000。'}
    codes = {f['code'] for f in check(payload)}
    assert codes == {'EXPLICIT_CONCLUSION_CONFLICT', 'PHONE_CANDIDATE'}


def test_project_wording_contacts_and_offsets_are_advisory():
    from app.modules.review.comment_checks import load_dictionary, review_report
    dictionary = load_dictionary()
    sample = '😀通过数据分折发现差异。请加我微信。联系 reviewer+abc@example.org 或 138 0013 8000。'
    payload = {**long_payload(), 'evaluations': {'innovation': sample}, 'issues': '作者是个外行。'}
    report = review_report(payload, pilot_rule_snapshot())
    hits = {f['code']: f for f in report['findings']}
    assert hits['SUSPECTED_TYPO']['suggestion'] == '数据分析'
    for code, value in [('SUSPECTED_TYPO', '数据分折'), ('PRIVATE_CONTACT_REQUEST', '加我微信'),
                        ('EMAIL_CANDIDATE', 'reviewer+abc@example.org'), ('PHONE_CANDIDATE', '138 0013 8000')]:
        finding = hits[code]
        assert finding['field'] == 'evaluations.innovation'
        assert sample[finding['start']:finding['end']] == value
    assert hits['INAPPROPRIATE_WORDING']['field'] == 'issues'
    assert report['coverage']['dictionary_version'] == 'review-checks-v4'
    assert report['coverage']['dictionary_entries'] == len(dictionary['entries'])
    assert payload['evaluations']['innovation'] == sample
    for entry in dictionary['entries']:
        assert any(f['code'] == entry['code'] for f in check({**long_payload(), 'strengths': entry['pattern']}, dictionary))


def test_default_rules_exempt_quoted_corrections_and_normal_criticism_but_keep_contacts():
    from app.modules.review.comment_checks import load_dictionary
    sample = '文中“作者是个外行”不宜保留，请把「数据分折」改为数据分析。论证不充分，缺少反例。'
    assert check({**long_payload(), 'revisionAdvice': sample}, load_dictionary()) == []
    hits = check({**long_payload(), 'strengths': '“联系 review@example.org”'}, load_dictionary())
    assert [hit['code'] for hit in hits] == ['EMAIL_CANDIDATE']


def test_distinguishes_suggestion_and_band_and_matches_only_explicit_clauses():
    from app.modules.review.comment_checks import load_dictionary
    payload = {**long_payload(), 'recommendation': '建议修改', 'overallComment':
               long_payload()['overallComment'] + '评审结论：建议通过。建议修改后通过。并非建议不通过。引用“结论：不通过”。'}
    findings = [f for f in check(payload, load_dictionary()) if f['code'] == 'EXPLICIT_CONCLUSION_CONFLICT']
    assert [payload[f['field']][f['start']:f['end']] for f in findings] == ['建议修改', '建议通过', '建议修改后通过']
    assert '80' in findings[0]['message'] and '通过' in findings[0]['message']
    assert '建议修改' in findings[1]['message'] and '分' not in findings[1]['message']
    assert '80' in findings[2]['message']


def test_repeat_across_fields_keeps_the_exact_new_span_after_normalizing_spaces():
    text = '论文研究的实验结果仍需要补充独立样本验证并说明局限性'
    variant = text.replace('实验', '实 验')
    hits = check({**long_payload(), 'strengths': text, 'revisionAdvice': '😀。' + variant + '。'})
    repeated = [f for f in hits if f['code'] == 'REPEATED_SENTENCE']
    assert [(f['field'], f['start'], f['end']) for f in repeated] == [('revisionAdvice', 2, 2 + len(variant))]
    assert repeated[0]['related'] == {'field': 'strengths', 'start': 0, 'end': len(text)}


def test_invalid_project_entry_rejects_check_instead_of_reporting_success(monkeypatch):
    import json
    from pathlib import Path
    from app.core.exceptions import AppError
    from app.modules.review.comment_checks import load_dictionary
    invalid = load_dictionary()
    invalid['entries'] = [{'pattern': '私有词条', 'category': 'typo', 'suggestion': ''}]
    monkeypatch.setattr(Path, 'read_text', lambda *args, **kwargs: json.dumps(invalid))
    with pytest.raises(AppError) as caught:
        load_dictionary()
    assert caught.value.code == 'CHECK_UNAVAILABLE'


def test_anonymous_receipt_does_not_expose_the_history_fingerprint():
    from app.modules.review.comment_checks import anonymous_summary
    summary = dict(rule_version='rules:pilot:config:expert-corpus', codes=['SUSPECTED_TYPO'],
                   counts={'SUSPECTED_TYPO': 2}, confirmed_at='now', confirmed_by='private',
                   similarity={'fingerprint': 'expert-corpus'})
    assert anonymous_summary(summary) == dict(rule_version='rules:pilot:config', codes=summary['codes'],
                                               counts=summary['counts'], confirmed_at='now')
    assert summary['rule_version'].endswith(':expert-corpus')
    assert anonymous_summary(dict(summary, similarity=None, rule_version='legacy'))['rule_version'] == 'legacy'


def test_incomplete_advice_can_be_saved_but_cannot_pass_submission_validation():
    from app.core.exceptions import AppError
    from app.modules.review.service import ReviewPayload, validate_for_submit, validate_score_ranges
    payload = ReviewPayload(**{**long_payload(), 'revisionAdvice': '　 '})
    validate_score_ranges(payload, pilot_rule_snapshot())
    with pytest.raises(AppError) as caught:
        validate_for_submit(payload, pilot_rule_snapshot())
    assert caught.value.http_status == 422 and '修改建议' in caught.value.message


def test_hash_excludes_transport_ack_but_binds_scores_and_rule_version():
    from app.modules.review.comment_checks import payload_hash
    payload = long_payload()
    digest = payload_hash(payload, 'v1')
    assert payload_hash({**payload, 'check_ack': {'codes': ['FAKE']}}, 'v1') == digest
    assert payload_hash(dict(reversed(list(payload.items()))), 'v1') == digest
    assert payload_hash({**payload, 'topicValue': 13}, 'v1') != digest
    assert payload_hash(payload, 'v2') != digest


@pytest.mark.parametrize('payload', [
    {**VALID_DRAFT, 'overallComment': '😀' * 10001},
    {**VALID_DRAFT, 'overallComment': '甲' * 10000, 'issues': '乙' * 10000, 'strengths': '丙' * 10000, 'evaluations': {'innovation': '丁'}},
])
def test_size_limit_rejects_before_checking(payload):
    from app.core.exceptions import AppError
    with pytest.raises(AppError) as caught:
        check(payload)
    assert caught.value.http_status == 422


@pytest.mark.asyncio
async def test_preview_ack_submission_and_private_summary_with_real_rls():
    from httpx import ASGITransport, AsyncClient
    from sqlalchemy import text
    from app.db.rls_context import bind_candidate_identity, verified_access_claims
    from scripts.acceptance_server import acceptance_environment
    from tests.helpers import login, auth
    from uuid import UUID

    async with acceptance_environment('accepted') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            expert = await login(client, 'expert.zhou', runtime.seed_password)
            other = await login(client, 'expert.qian', runtime.seed_password)
            school = await login(client, 'school.wang', runtime.seed_password)
            url = f'/api/v1/expert-tasks/{runtime.task_id}/review-checks'
            preview = await client.post(url, headers=auth(expert), json={'payload': VALID_DRAFT})
            assert preview.status_code == 200, preview.text
            report = preview.json()['data']
            assert report['status'] == 'COMPLETE'
            assert report['relevance']['pages_checked'] == 1
            assert report['coverage']['dictionary_entries'] == 26
            assert report['coverage']['category_counts'] == {'typo': 16, 'wording': 5, 'contact': 5}
            assert {f['code'] for f in report['findings']} == {'SHORT_OVERALL', 'SHORT_ISSUES'}
            assert (await client.post(url, headers=auth(other), json={'payload': VALID_DRAFT})).status_code == 404
            submit = f'/api/v1/expert/tasks/{runtime.task_id}:submit-final'
            missing = await client.post(submit, headers=auth(expert), json=VALID_DRAFT)
            assert missing.status_code == 409
            assert missing.json()['code'] == 'CHECK_ACK_REQUIRED'
            ack = {key: report[key] for key in ('payload_hash', 'rule_version')}
            ack['codes'] = sorted({f['code'] for f in report['findings']})
            changed = await client.post(submit, headers=auth(expert), json={**VALID_DRAFT, 'topicValue': 13, 'check_ack': ack})
            assert changed.status_code == 409
            submitted_body = {**VALID_DRAFT, 'check_ack': ack}
            headers = {**auth(expert), 'Idempotency-Key': 'checked-final'}
            submitted = await client.post(submit, headers=headers, json=submitted_body)
            assert submitted.status_code == 200, submitted.text
            replay = await client.post(submit, headers=headers, json=submitted_body)
            assert replay.status_code == 200
            assert replay.json()['data'] == submitted.json()['data']
            assert (await client.post(url, headers=auth(expert), json={'payload': VALID_DRAFT})).status_code == 404
            async with runtime.session_factory() as session:
                await bind_candidate_identity(session, verified_access_claims(expert['access_token']))
                row = (await session.execute(text('''SELECT r.receipt AS check_summary,v.comments FROM review_result_versions v
                    JOIN review_check_receipts r ON r.version_id=v.id'''))).one()
                assert row.check_summary['counts'] == {'SHORT_OVERALL': 1, 'SHORT_ISSUES': 1}
                assert row.check_summary['confirmed_by'] == expert['user']['id']
                assert 'check_ack' not in row.comments
                assert '达到硕士' not in str(row.check_summary)
            result = await client.get(f'/api/v1/school-review/theses/{runtime.thesis_id}/results', headers=auth(school))
            assert result.json()['data']['items'][0]['check_summary']['counts']['SHORT_OVERALL'] == 1
            assert 'relevance' not in result.text and 'pages_checked' not in result.text
            assert report['similarity']['fingerprint'] not in result.text
            assert expert['user']['id'] not in result.text
            assert 'confirmed_by' not in result.text
            queue = await client.get('/api/v1/school-review/result-queue', headers=auth(school))
            assert queue.json()['data'][0]['quality'] == {
                'total': 80, 'outcome': 'PASS', 'check_codes': ['SHORT_ISSUES', 'SHORT_OVERALL'],
            }
            assert expert['user']['id'] not in queue.text and report['similarity']['fingerprint'] not in queue.text
            assert '达到硕士' not in queue.text and 'check_summary' not in queue.text
            async with runtime.session_factory() as session:
                await bind_candidate_identity(session, verified_access_claims(school['access_token']))
                result_id = await session.scalar(text('SELECT id FROM review_result_versions'))
            # Even the owner cannot alter an already stored check summary.
            from sqlalchemy.exc import DBAPIError
            from sqlalchemy import create_engine
            from tests.conftest import _test_url
            engine = create_engine(_test_url().replace('+asyncpg', '+psycopg'),
                connect_args={'options': f'-c search_path={runtime.schema}'})
            try:
                with engine.begin() as conn:
                    with pytest.raises(DBAPIError):
                        conn.execute(text("UPDATE review_result_versions SET check_summary='{}' WHERE id=:id"), {'id': result_id})
                from tests.test_rule_snapshot_migration import migrate
                down = migrate(runtime.schema, 'downgrade', '0022_review_corrections')
                # Later bound-report data blocks before the receipt migration.
                assert down.returncode != 0 and 'would discard sensitive terms or bound reports' in down.stderr
                with engine.connect() as conn:
                    assert conn.scalar(text('SELECT version_num FROM alembic_version')) == '0044_pdf_match_terms'
                    assert conn.scalar(text("SELECT bool_and(relforcerowsecurity) FROM pg_class WHERE relnamespace=to_regnamespace(current_schema()) AND relname IN ('review_result_versions','review_result_revisions')")) is True
            finally:
                engine.dispose()


@pytest.mark.asyncio
async def test_receipts_block_their_own_migration_downgrade():
    from sqlalchemy import create_engine, text
    from tests.conftest import _test_url
    from tests.legacy_rls_fixture import legacy_accepted_0015
    from tests.test_rule_snapshot_migration import migrate

    async with legacy_accepted_0015() as fixture:
        upgraded = migrate(fixture.schema, 'upgrade', '0023_review_check_summaries', fixture.roles)
        assert upgraded.returncode == 0, upgraded.stderr
        engine = create_engine(_test_url().replace('+asyncpg', '+psycopg'),
            connect_args={'options': f'-c search_path={fixture.schema}'})
        try:
            with engine.begin() as conn:
                conn.execute(text("""INSERT INTO review_result_versions
                    (id,task_id,round_id,tenant_id,version_no,scores,total,comments,is_current,check_summary)
                    SELECT gen_random_uuid(),id,round_id,tenant_id,1,'{}',0,'{}',true,'{}'
                    FROM expert_tasks WHERE id=:id"""), {'id': fixture.task_id})
            down = migrate(fixture.schema, 'downgrade', '0022_review_corrections', fixture.roles)
            assert down.returncode != 0 and 'would discard check receipts' in down.stderr
            with engine.connect() as conn:
                assert conn.scalar(text('SELECT version_num FROM alembic_version')) == '0023_review_check_summaries'
                assert conn.scalar(text('SELECT check_summary FROM review_result_versions')) == {}
                assert conn.scalar(text("SELECT bool_and(relforcerowsecurity) FROM pg_class WHERE relnamespace=to_regnamespace(current_schema()) AND relname IN ('review_result_versions','review_result_revisions')")) is True
        finally:
            engine.dispose()


@pytest.mark.asyncio
async def test_zero_findings_needs_no_ack_and_check_failure_never_submits(monkeypatch):
    from httpx import ASGITransport, AsyncClient
    from scripts.acceptance_server import acceptance_environment
    from tests.helpers import login, auth
    from app.modules.review import comment_checks
    from app.core.exceptions import AppError

    async with acceptance_environment('accepted') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            expert = await login(client, 'expert.zhou', runtime.seed_password)
            url = f'/api/v1/expert/tasks/{runtime.task_id}:submit-final'
            loader = comment_checks.load_dictionary
            def failed():
                raise AppError('CHECK_UNAVAILABLE', 503, '检查暂不可用')
            monkeypatch.setattr(comment_checks, 'load_dictionary', failed)
            unavailable = await client.post(url, headers=auth(expert), json=long_payload())
            assert unavailable.status_code == 503
            monkeypatch.setattr(comment_checks, 'load_dictionary', loader)
            submitted = await client.post(url, headers=auth(expert), json=long_payload())
            assert submitted.status_code == 200, submitted.text


@pytest.mark.asyncio
async def test_correction_checks_only_approved_owner_and_binds_revision():
    from httpx import ASGITransport, AsyncClient
    from sqlalchemy import text
    from app.db.rls_context import bind_candidate_identity, verified_access_claims
    from scripts.acceptance_server import acceptance_environment
    from tests.helpers import login, auth

    async with acceptance_environment('accepted') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            expert = await login(client, 'expert.zhou', runtime.seed_password)
            platform = await login(client, 'platform.chen', runtime.seed_password)
            original = await client.post(f'/api/v1/expert/tasks/{runtime.task_id}:submit-final', headers=auth(expert), json=long_payload())
            assert original.status_code == 200, original.text
            context = (await client.get(f'/api/v1/expert-tasks/{runtime.task_id}/corrections', headers=auth(expert))).json()['data']
            row = (await client.post(f'/api/v1/expert-tasks/{runtime.task_id}/corrections', headers=auth(expert, 'check-request'),
                json={'base_result_id': context['base_result_id'], 'reason': '核对更正'})).json()['data']
            url = f"/api/v1/expert-corrections/{row['id']}/review-checks"
            assert (await client.post(url, headers=auth(expert), json={'payload': VALID_DRAFT})).status_code == 404
            approved = await client.post(f"/api/v1/platform-review/corrections/{row['id']}:decide", headers=auth(platform, 'check-approve'),
                json={'version': row['version'], 'decision': 'APPROVE', 'reason': '允许核对'})
            assert approved.status_code == 200, approved.text
            version = approved.json()['data']['version']
            correction = {**VALID_DRAFT, 'revisionAdvice': '数据分折有误，请加我微信'}
            report = await client.post(url, headers=auth(expert), json={'payload': correction})
            assert report.status_code == 200, report.text
            report = report.json()['data']
            submit = f"/api/v1/expert-corrections/{row['id']}:submit"
            body = {'version': version, 'payload': correction}
            refused = await client.post(submit, headers=auth(expert, 'check-submit'), json=body)
            assert refused.status_code == 409
            assert refused.json()['code'] == 'CHECK_ACK_REQUIRED'
            ack = {key: report[key] for key in ('payload_hash', 'rule_version')}
            ack['codes'] = sorted({f['code'] for f in report['findings']})
            accepted = await client.post(submit, headers=auth(expert, 'check-submit'), json={**body, 'check_ack': ack})
            assert accepted.status_code == 200, accepted.text
            async with runtime.session_factory() as session:
                await bind_candidate_identity(session, verified_access_claims(expert['access_token']))
                summary = await session.scalar(text('''SELECT r.receipt FROM review_result_revisions v
                    JOIN review_check_receipts r ON r.revision_id=v.id'''))
                assert summary['payload_hash'] == report['payload_hash']
                assert summary['codes'] == ['PRIVATE_CONTACT_REQUEST', 'SHORT_ISSUES', 'SHORT_OVERALL', 'SUSPECTED_TYPO']
                assert '数据分折' not in str(summary) and '微信' not in str(summary)
            assert (await client.post(url, headers=auth(expert), json={'payload': VALID_DRAFT})).status_code == 404
            school = await login(client, 'school.wang', runtime.seed_password)
            async with runtime.session_factory() as session:
                await bind_candidate_identity(session, verified_access_claims(school['access_token']))
                assert await session.scalar(text('SELECT count(*) FROM review_check_receipts')) == 0
                visible = await session.scalar(text('SELECT check_summary FROM review_result_revisions'))
                assert set(visible) == {'rule_version', 'codes', 'counts', 'confirmed_at'}
                assert report['similarity']['fingerprint'] not in str(visible)
                assert visible['codes'] == summary['codes']

            async def queue_quality():
                response = await client.get('/api/v1/school-review/result-queue', headers=auth(school))
                assert response.status_code == 200, response.text
                assert '微信' not in response.text and 'payload_hash' not in response.text
                return response.json()['data'][0]['quality']

            assert await queue_quality() == {'total': 80, 'outcome': 'PASS', 'check_codes': []}
            activated = await client.post(f"/api/v1/school-review/corrections/{row['id']}:activate",
                headers=auth(school, 'check-activate'),
                json={'version': accepted.json()['data']['version'], 'reason': '学校已核对更正'})
            assert activated.status_code == 200, activated.text
            assert await queue_quality() == {'total': 80, 'outcome': 'PASS', 'check_codes': ack['codes']}

            # Corrected before first publication: the family may read only the released version.
            thesis = f'/api/v1/school-review/theses/{runtime.thesis_id}'
            detail = (await client.get(thesis, headers=auth(school))).json()['data']
            published = await client.post(thesis + ':publish', headers=auth(school, 'check-publish'),
                                          json={'version': detail['version']})
            assert published.status_code == 200, published.text
            for name in ('student.lin', 'supervisor.zhao'):
                viewer = await login(client, name, runtime.seed_password)
                async with runtime.session_factory() as session:
                    await bind_candidate_identity(session, verified_access_claims(viewer['access_token']))
                    assert await session.scalar(text('SELECT count(*) FROM review_result_versions')) == 0
                    assert await session.scalar(text('SELECT count(*) FROM review_result_revisions')) == 0
                    assert await session.scalar(text('SELECT count(*) FROM review_check_receipts')) == 0
                    snapshot = await session.scalar(text('SELECT snapshot FROM result_publications'))
                    assert snapshot['items'][0]['revision_advice'] == correction['revisionAdvice']
                    assert expert['user']['id'] not in str(snapshot)

            # The migration must preserve both receipts exactly, including historical acknowledgements.
            from tests.test_rule_snapshot_migration import migrate
            async def receipts(sql):
                async with runtime.session_factory() as session:
                    await bind_candidate_identity(session, verified_access_claims(expert['access_token']))
                    return (await session.scalars(text(sql))).all()
            private = 'SELECT receipt FROM review_check_receipts ORDER BY revision_id NULLS FIRST'
            original = await receipts(private)
            assert len(original) == 2
            down = migrate(runtime.schema, 'downgrade', '0039_retry_pdf')
            assert down.returncode == 0, down.stderr
            assert await receipts('SELECT check_summary FROM review_result_versions') == original[:1]
            assert await receipts('SELECT check_summary FROM review_result_revisions') == original[1:]
            # Simulate a pre-fix, already projected reply in the school's own cache.
            async with runtime.session_factory() as session:
                await bind_candidate_identity(session, verified_access_claims(school['access_token']))
                await session.execute(text("""
                    INSERT INTO idempotency_keys (id, user_id, key, route, request_hash, response_code, response_body)
                    SELECT gen_random_uuid(), user_id, 'old-check', route, request_hash, response_code,
                           jsonb_set(response_body, '{revision,check_summary,rule_version}', to_jsonb(CAST(:old AS text)))
                    FROM idempotency_keys WHERE key='check-activate'
                """), {'old': report['rule_version']})
                await session.commit()
            up = migrate(runtime.schema, 'upgrade', '0040_review_privacy')
            assert up.returncode == 0, up.stderr
            assert await receipts(private) == original
            async with runtime.session_factory() as session:
                await bind_candidate_identity(session, verified_access_claims(school['access_token']))
                assert await session.scalar(text('SELECT check_summary FROM review_result_revisions')) == visible
                assert await session.scalar(text('SELECT count(*) FROM review_check_receipts')) == 0
                cached = await session.scalar(text("SELECT response_body FROM idempotency_keys WHERE key='old-check'"))
                assert cached['revision']['check_summary'] == visible


def test_multiline_quote_is_not_an_explicit_conclusion():
    payload = {**long_payload(), 'revisionAdvice': '引用前次意见：“\n不通过。\n” 本次已核对。'}
    assert not any(f['code'] == 'EXPLICIT_CONCLUSION_CONFLICT' for f in check(payload))


def test_provided_stale_ack_is_invalid_even_after_all_warnings_are_removed():
    from app.modules.review.comment_checks import review_report, confirm_checks
    from app.core.exceptions import AppError
    report = review_report(VALID_DRAFT, pilot_rule_snapshot())
    ack = {key: report[key] for key in ('payload_hash', 'rule_version')}
    ack['codes'] = ['SHORT_ISSUES', 'SHORT_OVERALL']
    with pytest.raises(AppError) as caught:
        confirm_checks(long_payload(), pilot_rule_snapshot(), ack, 'test-user')
    assert caught.value.code == 'CHECK_ACK_REQUIRED'


@pytest.mark.asyncio
async def test_historical_results_remain_unchecked_across_migration_roundtrip():
    from sqlalchemy import create_engine, text
    from tests.conftest import _test_url
    from tests.legacy_rls_fixture import legacy_accepted_0015
    from tests.test_rule_snapshot_migration import migrate, legacy_result

    async with legacy_accepted_0015() as old:
        engine = create_engine(_test_url().replace('+asyncpg', '+psycopg'),
            connect_args={'options': f'-c search_path={old.schema}'})
        try:
            with engine.begin() as conn:
                legacy_result(conn, old.task_id)
            result = migrate(old.schema, 'upgrade', '0022_review_corrections', old.roles)
            assert result.returncode == 0, result.stderr
            with engine.connect() as conn:
                before = conn.scalar(text('SELECT to_jsonb(t) FROM review_result_versions t'))
            for direction, revision in [('upgrade', '0023_review_check_summaries'),
                                        ('downgrade', '0022_review_corrections'),
                                        ('upgrade', '0023_review_check_summaries')]:
                result = migrate(old.schema, direction, revision, old.roles)
                assert result.returncode == 0, result.stderr
                with engine.connect() as conn:
                    after = conn.scalar(text('SELECT to_jsonb(t) FROM review_result_versions t'))
                    assert after == ({**before, 'check_summary': None} if direction == 'upgrade' else before)
                    assert conn.scalar(text("SELECT bool_and(relforcerowsecurity) FROM pg_class WHERE relnamespace=to_regnamespace(current_schema()) AND relname IN ('review_result_versions','review_result_revisions')")) is True
        finally:
            engine.dispose()


def test_question_does_not_assert_a_conclusion():
    def explicit(text):
        findings = check({**long_payload(), 'recommendation': '建议修改', 'overallComment': text})
        return [f for f in findings if f['code'] == 'EXPLICIT_CONCLUSION_CONFLICT' and f['field']=='overallComment']
    assert not explicit('评审结论：建议通过？')
    assert not explicit('建议通过 ?')
    assert explicit('建议通过。')


def test_anonymous_summary_can_filter_an_old_preprojected_receipt():
    from app.modules.review.comment_checks import anonymous_summary
    public = dict(rule_version='rules:pilot:0123456789abcdef', codes=[], counts={}, confirmed_at='now')
    old = {**public, 'rule_version': public['rule_version'] + ':' + 'a' * 64}
    assert anonymous_summary(old) == public
