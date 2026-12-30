import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

from app.db.rls_context import bind_candidate_identity, verified_access_claims
from scripts.acceptance_server import acceptance_environment
from tests.helpers import auth, login
from tests.test_expert_operations import dispatch_fixture


@pytest.mark.asyncio
async def test_profile_change_is_private_and_affects_matching_only_after_approval():
    async with acceptance_environment('empty') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            platform, paper, zhou = await dispatch_fixture(client, runtime)
            expert = await login(client, 'expert.zhou', runtime.seed_password)
            other = await login(client, 'expert.qian', runtime.seed_password)
            school = await login(client, 'school.wang', runtime.seed_password)
            profile = '/api/v1/expert/profile'
            submit = profile + '/changes'
            base = '/api/v1/platform-review'
            assert (await client.get(profile, headers=auth(school))).status_code == 403

            async def mine(actor=expert):
                res = await client.get(profile, headers=auth(actor))
                assert res.status_code == 200, res.text
                assert all(k not in res.text for k in ('conflicts', 'source_note', 'reviewed_by', 'schools'))
                return res.json()['data']

            async def match():
                response = await client.get(base + '/dispatch-candidates', headers=auth(platform),
                                            params={'thesis_id': paper['id']})
                return next(r for r in response.json()['data'] if r['expert_id'] == zhou['id'])

            initial = await mine()
            assert initial['latest_change'] is None
            assert '0812' in {item['code'] for item in initial['disciplines']}
            body = {**initial['current'], 'version': initial['version'], 'keywords': ['盲审'],
                    'research_directions': ['多校盲审']}
            for changes in ({'expert_id': zhou['id']}, {'qualification_status': 'APPROVED'},
                            {'discipline_codes': ['invalid']}, {'keywords': ['x']},
                            {'secondary_disciplines': [{'discipline_code': '0412', 'name': '未选专业'}]}):
                assert (await client.post(submit, headers=auth(expert, 'bad'), json={**body, **changes})).status_code == 422
            for _ in range(2):
                res = await client.post(submit, headers=auth(expert, 'submit'), json=body)
                assert res.status_code == 201, res.text
            assert (await client.post(submit, headers=auth(expert, 'duplicate'), json=body)).status_code == 409
            assert (await mine(other))['latest_change'] is None
            assert (await mine())['current'] == initial['current']
            assert (await match())['match_score'] == 0
            for actor, count in ((expert, 1), (other, 0), (school, 0), (platform, 1)):
                async with runtime.session_factory() as session:
                    await bind_candidate_identity(session, verified_access_claims(actor['access_token']))
                    assert await session.scalar(text('SELECT count(*) FROM expert_profile_changes')) == count
                    if actor == expert:
                        assert (await session.execute(text(
                            "UPDATE expert_profile_changes SET reason='self' RETURNING id"))).all() == []

            pending = (await client.get(base + '/experts?profile_status=pending', headers=auth(platform))).json()['data']
            assert len(pending) == 1 and pending[0]['pending_change']['proposed']['keywords'] == ['盲审']
            review = base + '/expert-profile-changes/' + pending[0]['pending_change']['id'] + ':review'
            decision = dict(version=zhou['version'], status='APPROVED', reason='已核对方向')
            assert (await client.post(review, headers=auth(expert, 'self'), json=decision)).status_code == 403
            for _ in range(2):
                result = await client.post(review, headers=auth(platform, 'approve'), json=decision)
                assert result.status_code == 200, result.text
            assert (await client.post(review, headers=auth(platform, 'again'), json=decision)).status_code == 409
            approved = await mine()
            assert approved['version'] == initial['version'] + 1
            assert approved['latest_change']['status'] == 'APPROVED'
            assert approved['current']['keywords'] == ['盲审'] and (await match())['match_score'] == 5
            assert (await client.post(submit, headers=auth(expert, 'old'), json=body)).status_code == 409

            # A platform edit cannot be silently overwritten by a pending proposal.
            body.update(version=approved['version'], keywords=['论文'])
            assert (await client.post(submit, headers=auth(expert, 'another'), json=body)).status_code == 201
            review = base + '/expert-profile-changes/' + (await mine())['latest_change']['id'] + ':review'
            changed = await client.patch(base + '/experts/' + zhou['id'], headers=auth(platform),
                                         json={**body, 'unit': '某大学', 'title': '教授', 'keywords': ['计算']})
            decision['version'] = changed.json()['data']['version']
            assert (await client.post(review, headers=auth(platform, 'stale'), json=decision)).status_code == 409
            decision.update(status='REJECTED', reason=' ')
            assert (await client.post(review, headers=auth(platform, 'empty'), json=decision)).status_code == 422
            decision.update(reason='请核对最新资料')
            assert (await client.post(review, headers=auth(platform, 'return'), json=decision)).status_code == 200
            final = await mine()
            assert final['latest_change']['reason'] == decision['reason']
            assert final['current']['keywords'] == ['计算']
            body['version'] = final['version']
            assert (await client.post(submit, headers=auth(expert, 'retry'), json=body)).status_code == 201
