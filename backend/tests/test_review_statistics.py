"""School aggregates through the restricted business connection."""
from datetime import datetime
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import column, create_engine, func, literal, select, text
from sqlalchemy.dialects.postgresql import JSONB

from app.modules.review.rules import pilot_rule_snapshot
from app.modules.statistics.service import _publication_scores, _score_aggregates
from scripts.acceptance_server import acceptance_environment
from tests.conftest import _test_url
from tests.helpers import auth, login
from tests.test_dashboard_metrics import populate_cases
from tests.test_review import VALID_DRAFT

URL = '/api/v1/school-review/statistics'


async def statistics(client, school, **dates):
    response = await client.get(URL, headers=auth(school), params=dates)
    assert response.status_code == 200, response.text
    assert 'no-store' in response.headers['cache-control']
    data = response.json()['data']
    assert set(data) == {'as_of', 'start_date', 'end_date', 'rows', 'analysis'}
    assert datetime.fromisoformat(data['as_of']).tzinfo is not None
    assert (data['start_date'], data['end_date']) == (dates.get('start_date'), dates.get('end_date'))
    assert {r['batch_id'] for r in data['analysis']} == {
        r['batch_id'] for r in data['rows'] if r['published']
    }
    for batch in data['analysis']:
        assert set(batch) == {'batch_id', 'scored', 'score_sum', 'bands', 'complete', 'dimensions'}
        assert sum(b['count'] for b in batch['bands']) == batch['scored']
    return data['rows'], data['analysis']


async def post(client, path, actor, **body):
    response = await client.post('/api/v1/' + path, headers=auth(actor, str(uuid4())), json=body)
    assert response.status_code == 200, response.text
    return response.json()['data']


def prepare_dispatch_cohort(runtime, ids):
    # Adjust only the synthetic rounds in the owned schema. Thesis dates remain different.
    engine = create_engine(_test_url().replace('+asyncpg', '+psycopg'),
                           connect_args={'options': f'-c search_path={runtime.schema}'})
    try:
        with engine.begin() as conn:
            conn.execute(text("UPDATE review_rounds SET created_at = '2026-10-30 00:00Z'"))
            # The round's frozen subject can differ from the current student profile.
            conn.execute(text("""UPDATE review_rounds SET discipline_code = '0854', discipline_name = '电子信息'
                                 WHERE thesis_id = :id"""), {'id': ids['reviewing']})
            conn.execute(text("UPDATE review_rounds SET created_at = :sent WHERE thesis_id = :id"), [
                {'id': ids[label], 'sent': datetime.fromisoformat(sent)} for label, sent in [
                    ('invited', '2026-10-31T15:59:59.999999Z'),
                    ('waiting', '2026-10-31T16:00:00Z'),
                    ('old_date', '2026-11-01T15:59:59.999999Z'),
                    ('reviewing', '2026-11-01T16:00:00Z'),
                ]
            ])
    finally:
        engine.dispose()


@pytest.mark.asyncio
async def test_scope_dispatch_dates_and_progress():
    async with acceptance_environment('published') as runtime:
        ids = populate_cases(runtime)
        prepare_dispatch_cohort(runtime, ids)
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            school = await login(client, 'school.wang', runtime.seed_password)
            assert (await client.get(URL)).status_code == 401
            for name in ('student.lin', 'platform.chen', 'expert.zhou', 'supervisor.zhao', 'admin.system'):
                actor = await login(client, name, runtime.seed_password)
                assert (await client.get(URL, headers=auth(actor))).status_code == 403

            for params in [
                {'start_date': '2026-11-01'}, {'end_date': '2026-11-01'},
                {'start_date': '2026-11-02', 'end_date': '2026-11-01'},
                {'start_date': '2026-02-29', 'end_date': '2026-11-01'},
                {'start_date': '1700000000', 'end_date': '2026-11-01'},
                {'start_date': '20261101', 'end_date': '2026-11-01'},
            ]:
                assert (await client.get(URL, headers=auth(school), params=params)).status_code == 422

            rows, analysis = await statistics(client, school)
            assert len(analysis) == 1
            # Exclude the foreign tenant, terminated thesis, superseded version and cancelled round.
            # A cancelled invitation on a live round returns that thesis to the waiting queue.
            assert {r['batch_code'] for r in rows} == {
                '2026-spring', 'e05-waiting', 'e05-cancelled', 'e05-invited', 'e05-reviewing',
                'e05-old_date', 'e05-score59', 'e05-score60', 'e05-score79',
            }
            for row in rows:
                assert set(row) == {
                    'batch_id', 'batch_code', 'batch_name', 'college_id', 'college_name',
                    'discipline_code', 'discipline_name', 'sent', 'waiting', 'invited', 'in_review',
                    'submitted', 'published', 'passed', 'revision_required', 'failed',
                }
                assert row['college_id'] and row['college_name'] == '计算机学院'
                discipline = ('0854', '电子信息') if row['batch_code'] == 'e05-reviewing' else ('0812', '计算机科学与技术')
                assert (row['discipline_code'], row['discipline_name']) == discipline
                assert row['sent'] == sum(row[k] for k in ('waiting', 'invited', 'in_review', 'submitted')) == 1
            assert [sum(r[k] for r in rows) for k in (
                'waiting', 'invited', 'in_review', 'submitted', 'published', 'passed', 'revision_required', 'failed'
            )] == [2, 1, 2, 4, 1, 1, 0, 0]
            one_day, analysis = await statistics(client, school, start_date='2026-11-01', end_date='2026-11-01')
            assert analysis == []
            assert {r['batch_code'] for r in one_day} == {'e05-waiting', 'e05-old_date'}
            assert await statistics(client, school, start_date='2026-01-01', end_date='2026-01-31') == ([], [])

            path = f"school-review/theses/{ids['score59']}"
            paper = (await client.get('/api/v1/' + path, headers=auth(school))).json()['data']
            await post(client, path + ':publish', school, version=paper['version'])
            rows, analysis = await statistics(client, school)
            failed = next(r for r in rows if r['batch_code'] == 'e05-score59')
            assert failed['published'] == failed['failed'] == 1
            score = next(r for r in analysis if r['batch_id'] == failed['batch_id'])
            assert score['scored'] == score['complete'] == 1
            assert score['score_sum'] == 59
            assert score['bands'] == [
                {'min': lo, 'max': hi, 'count': int(lo == 0)}
                for lo, hi in ((0, 59), (60, 69), (70, 79), (80, 89), (90, 100))
            ]


@pytest.mark.asyncio
async def test_only_confirmed_publication_changes_the_outcome():
    async with acceptance_environment('published') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            school, expert, platform = [await login(client, name, runtime.seed_password)
                                        for name in ('school.wang', 'expert.zhou', 'platform.chen')]
            task = f'expert-tasks/{runtime.task_id}/corrections'
            base = (await client.get('/api/v1/' + task, headers=auth(expert))).json()['data']
            request = await post(client, task, expert, base_result_id=base['base_result_id'], reason='复核评分')
            cid = request['id']
            approval = await post(client, f'platform-review/corrections/{cid}:decide', platform,
                                  version=request['version'], decision='APPROVE', reason='同意核对')
            payload = {**VALID_DRAFT, 'topicValue': 0}
            check = await post(client, f'expert-corrections/{cid}/review-checks', expert, payload=payload)
            ack = {key: check[key] for key in ('payload_hash', 'rule_version')}
            ack['codes'] = sorted({item['code'] for item in check['findings']})
            pending = await post(client, f'expert-corrections/{cid}:submit', expert,
                                 version=approval['version'], payload=payload, check_ack=ack)
            [before], [original] = await statistics(client, school)
            assert (before['passed'], before['revision_required'], before['failed']) == (1, 0, 0)
            assert original['score_sum'] == 80
            assert original['bands'][3]['count'] == 1
            await post(client, f'school-review/corrections/{cid}:activate', school,
                       version=pending['version'], reason='确认更正')
            [after], [revised] = await statistics(client, school)
            assert after == {**before, 'passed': 0, 'revision_required': 1}
            assert after['sent'] == after['submitted'] == after['published'] == 1
            assert revised['scored'] == revised['complete'] == 1
            assert revised['score_sum'] == 68
            assert revised['bands'][1]['count'] == 1
            assert revised['dimensions'] == [
                {**dim, 'score_sum': payload[dim['key']]} for dim in pilot_rule_snapshot()['dimensions']
            ]


@pytest.mark.asyncio
async def test_legacy_scores_keep_valid_totals_without_inventing_missing_dimensions(db_session):
    # Exercise the database expressions on synthetic JSON, leaving immutable publications intact.
    rule = pilot_rule_snapshot()
    zero = {d['key']: 0 for d in rule['dimensions']}
    item = {'total': 0, 'scores': zero}
    base = {'total': 0, 'rule_snapshot': rule, 'items': [item]}
    snapshots = [
        base, {**base, 'rule_snapshot': {}}, {**base, 'items': []},
        {**base, 'items': [{'total': 0, 'scores': {'topicValue': 0}}]},
        {**base, 'items': [{'total': 0, 'scores': {**zero, 'topicValue': 1}}]},
        {**base, 'total': 16, 'items': [{'total': 16, 'scores': {**zero, 'topicValue': 16}}]},
        {'total': 100}, {'total': '80'}, {'total': 101}, {'total': False}, {'total': 0.5}, {},
    ]
    docs = func.jsonb_array_elements(literal(snapshots, JSONB)).table_valued(column('value', JSONB))
    edition = select(*_publication_scores(docs.c.value, rule)).subquery()
    metrics = _score_aggregates(edition.c, rule['dimensions'])
    counts = (await db_session.execute(select(*(v.label(k) for k, v in metrics.items())))).mappings().one()
    assert (counts['scored'], counts['score_sum'], counts['band_90']) == (7, 116, 1)
    assert counts['complete'] == 1 and counts['topicValue'] == 0
