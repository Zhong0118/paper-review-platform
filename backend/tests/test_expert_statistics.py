from uuid import UUID, uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import create_engine, text, update
from sqlalchemy.orm import Session

from app.modules.dispatch.models import ExpertTask
from app.modules.expert.models import Expert
from app.modules.tenant.models import InstitutionCatalog, Tenant
from app.modules.user.models import User
from scripts.acceptance_server import acceptance_environment
from tests.conftest import _test_url
from tests.helpers import auth, login
from tests.test_dashboard_metrics import populate_cases

URL = '/api/v1/platform-review/expert-statistics'
MAP_URL = '/api/v1/platform-review/geography'


def assign_profiles(runtime):
    # The published task and old_date stay with one expert. Give the other five
    # eligible tasks separate experts in this throwaway schema only.
    ids = populate_cases(runtime)
    engine = create_engine(_test_url().replace('+asyncpg', '+psycopg'),
                           connect_args={'options': f'-c search_path={runtime.schema}'})
    try:
        with Session(engine) as session:
            session.execute(text("UPDATE review_rounds SET created_at = '2026-11-01 16:00Z'"))
            session.execute(text("UPDATE review_rounds SET created_at = '2026-10-31 16:00Z' WHERE thesis_id = :id"),
                            {'id': ids['old_date']})
            for number, name in enumerate(('唯一示例高校', '同名示例高校', '同名示例高校')):
                session.add(InstitutionCatalog(code=f'999999999{number}', name=name, province='福建省',
                                               authority='示例', level='本科', kind='REGULAR', source_version='test'))
            session.flush()
            session.execute(update(Tenant).where(Tenant.code == 'demo-univ').values(institution_code='9999999990'))
            original = session.get(Expert, session.get(ExpertTask, UUID(runtime.task_id)).expert_id)
            original.title, original.unit = '教授', '唯一示例高校'
            original.doctoral_supervisor, original.masters_supervisor = True, True
            for i, label in enumerate(('reviewing', 'foreign', 'score59', 'score60', 'score79')):
                user = User(id=uuid4())
                session.add(user)
                session.flush()
                expert = Expert(user_id=user.id, discipline_codes=['0812'],
                                title='教授' if i < 2 else '自由填写的职称不可见',
                                unit='唯一示例高校' if i < 2 else '同名示例高校',
                                doctoral_supervisor=i < 3, masters_supervisor=True if i < 4 else None)
                session.add(expert)
                session.flush()
                session.execute(update(ExpertTask).where(ExpertTask.thesis_id == UUID(ids[label]))
                                .values(expert_id=expert.id))
            session.commit()
    finally:
        engine.dispose()


@pytest.mark.asyncio
async def test_only_platform_sees_independent_anonymous_expert_distributions():
    async with acceptance_environment('published') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            platform = auth(await login(client, 'platform.chen', runtime.seed_password))
            assert (await client.get(URL)).status_code == 401
            for username in ('school.wang', 'expert.zhou', 'admin.system'):
                token = await login(client, username, runtime.seed_password)
                assert (await client.get(URL, headers=auth(token))).status_code == 403
            for params in ({'tenant_id': 'x'}, {'start_date': '2026-11-01'}):
                assert (await client.get(URL, headers=platform, params=params)).status_code == 422

            assign_profiles(runtime)
            response = await client.get(URL, headers=platform)
            assert response.status_code == 200, response.text
            assert 'no-store' in response.headers['cache-control']
            data = response.json()['data']
            assert set(data) == {'as_of', 'start_date', 'end_date', 'tasks', 'experts', 'minimum', 'suppressed',
                                 'titles', 'supervisors', 'institutions'}
            assert (data['tasks'], data['experts'], data['minimum'], data['suppressed']) == (7, 6, 3, False)
            assert {i['label']: i['count'] for i in data['titles']} == {'教授': 3, '其他职称': 3}
            assert {i['label']: i['count'] for i in data['institutions']} == {'普通本科': 3, '未匹配': 3}
            # Two singletons plus the smallest visible group (4) must merge.
            assert data['supervisors'] == [{'label': '小样本合并', 'count': 6}]
            assert '自由填写' not in response.text and '示例高校' not in response.text

            for date, expected in [('2026-10-31', 0), ('2026-11-01', 1)]:
                params = {'start_date': date, 'end_date': date}
                small = (await client.get(URL, headers=platform, params=params)).json()['data']
                assert small['suppressed'] and small['experts'] == small['tasks'] == expected
                assert small['titles'] == small['supervisors'] == small['institutions'] == []


@pytest.mark.asyncio
async def test_geography_counts_sending_schools_and_receiving_tasks_separately():
    async with acceptance_environment('published') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            platform = auth(await login(client, 'platform.chen', runtime.seed_password))
            school = auth(await login(client, 'school.wang', runtime.seed_password))
            assert (await client.get(MAP_URL)).status_code == 401
            assert (await client.get(MAP_URL, headers=school)).status_code == 403
            for params in ({'tenant_id': 'x'}, {'start_date': '2026-11-01'}, {'province': '福建省'}):
                assert (await client.get(MAP_URL, headers=platform, params=params)).status_code == 422

            assign_profiles(runtime)
            response = await client.get(MAP_URL, headers=platform)
            assert response.status_code == 200, response.text
            assert 'no-store' in response.headers['cache-control']
            data = response.json()['data']
            assert set(data) == {'as_of', 'start_date', 'end_date', 'minimum', 'sending', 'receiving'}
            assert data['minimum'] == 3
            # One unlinked tenant. Three people accepted four tasks in the matched unit.
            for side, count, unmatched in [('sending', 9, 1), ('receiving', 4, 3)]:
                assert data[side] == dict(total=count + unmatched, unmatched=unmatched, withheld=0,
                    regions=[dict(province='福建省', count=count, unit_count=1,
                                  units=[dict(name='唯一示例高校', count=count)])])
            params = {'start_date': '2026-11-01', 'end_date': '2026-11-01'}
            one_day = (await client.get(MAP_URL, headers=platform, params=params)).json()['data']
            assert one_day['sending']['total'] == 1
            assert one_day['receiving'] == dict(total=1, unmatched=0, withheld=1, regions=[])


def test_geography_points_require_visible_matching_catalog_entries():
    from app.modules.statistics.geography import _distribution

    rows = [('北京市', '清华大学', 5, 3, '4111010003')]
    for receiving in (False, True):
        unit = _distribution(rows, receiving=receiving)['regions'][0]['units'][0]
        assert unit == dict(name='清华大学', count=5, point=dict(longitude=116.326667, latitude=40))
    for row in [('北京市', '清华大学', 5, 3, '9999999999'),
                ('北京市', '另一所大学', 5, 3, '4111010003'),
                ('天津市', '清华大学', 5, 3, '4111010003')]:
        assert _distribution([row], receiving=True)['regions'][0]['units'] == [
            dict(name=row[1], count=5)]


def test_geography_protects_small_provinces_and_all_sibling_units():
    from app.modules.statistics.geography import _distribution

    # Counts are tasks, privacy thresholds are distinct people.
    rows = [
        ('江苏省', 'A', 9, 1, '1'),
        ('浙江省', '浙江大学', 5, 3, '4133010335'),
        ('福建省', '福州大学', 4, 3, '4135010386'),
        ('福建省', 'D', 2, 1, '2'),
        ('任意文本', 'E', 7, 7, '3'),
    ]
    assert _distribution(rows, receiving=True) == {
        'total': 27, 'unmatched': 7, 'withheld': 14,
        'regions': [dict(province='福建省', count=6, unit_count=2, units=[])],
    }
