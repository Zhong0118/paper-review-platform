from datetime import datetime

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

from app.db.rls_context import bind_candidate_identity, verified_access_claims
from app.modules.dispatch import service
from app.shared import time_scope
from scripts.acceptance_server import acceptance_environment
from tests.helpers import auth, login
from tests.test_expert_operations import assignment, dispatch_fixture


@pytest.mark.asyncio
async def test_matching_policy_timer_candidate_and_command_agree(monkeypatch):
    async with acceptance_environment('empty') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            actor, paper, zhou = await dispatch_fixture(client, runtime)
            school = await login(client, 'school.wang', runtime.seed_password)
            base = '/api/v1/platform-review'
            rules = base + '/dispatch-rules'
            invite = f"{base}/theses/{paper['id']}:assign"
            body = dict(discipline_code='0812', expected_version=0, wait_minutes=30, require_match=False)
            headers = auth(actor)
            assert (await client.get(rules, headers=auth(school))).status_code == 403
            assert (await client.put(rules, headers=auth(school), json=body)).status_code == 403
            defaults = (await client.get(rules, headers=headers)).json()['data']
            initial = next(d for d in defaults if d['discipline_code'] == '0812')
            assert (initial['version'], initial['wait_minutes'], initial['require_match']) == (0, 0, False)
            for minutes in (True, -1, 1.5, 10081):
                assert (await client.put(rules, headers=headers, json={**body, 'wait_minutes': minutes})).status_code == 422
            for _ in range(2):
                saved = await client.put(rules, headers=auth(actor, 'rule-create'), json=body)
                assert saved.status_code == 200, saved.text
                assert saved.json()['data']['version'] == 1
            assert (await client.put(rules, headers=headers, json=body)).status_code == 409
            async with runtime.session_factory() as session:
                await bind_candidate_identity(session, verified_access_claims(school['access_token']))
                assert await session.scalar(text('SELECT count(*) FROM dispatch_matching_rules')) == 0

            async def queue():
                return (await client.get(base + '/dispatch-queue', headers=headers)).json()['data'][0]

            async def candidate():
                result = await client.get(base + '/dispatch-candidates', headers=headers, params={'thesis_id': paper['id']})
                return next(r for r in result.json()['data'] if r['expert_id'] == zhou['id'])

            waiting = await queue()
            assert waiting['matching']['waiting'] and not waiting['allowed_actions']
            row = await candidate()
            assert row['matching_version'] == 1 and not row['hard_allowed']
            command = assignment(paper, zhou)
            assert (await client.post(invite, headers=headers, json=command)).status_code == 409
            command['expected_matching_version'] = 1
            assert (await client.post(invite, headers=headers, json=command)).status_code == 409
            due = datetime.fromisoformat(waiting['matching']['ready_at'])
            with monkeypatch.context() as clock:
                clock.setattr(time_scope, 'utc_now', lambda: due)
                clock.setattr(service, 'utc_now', lambda: due)
                assert (await queue())['allowed_actions'] == ['ASSIGN_EXPERT']
                assert (await candidate())['hard_allowed']

            strict = {**body, 'expected_version': 1, 'wait_minutes': 0, 'require_match': True}
            assert (await client.put(rules, headers=headers, json=strict)).status_code == 200
            extra = await client.patch(base + '/experts/' + zhou['id'], headers=headers, json={
                'version': zhou['version'], 'unit':'测试大学', 'title':'教授', 'discipline_codes':['0812'],
                'secondary_disciplines':[{'discipline_code':'0812', 'name':'多校盲审'}]})
            assert extra.status_code == 200, extra.text
            command['expected_expert_version'] = extra.json()['data']['version']
            row = await candidate()
            assert row['secondary_matches'] == ['多校盲审'] and row['match_score'] == 0
            assert not row['hard_allowed']
            command['expected_matching_version'] = 2
            assert (await client.post(invite, headers=headers, json=command)).status_code == 409
            reset = {**body, 'expected_version': 2, 'wait_minutes': 0}
            assert (await client.put(rules, headers=headers, json=reset)).status_code == 200
            assert (await client.post(invite, headers=headers, json=command)).status_code == 409
            command['expected_matching_version'] = 3
            sent = await client.post(invite, headers=auth(actor, 'invite'), json=command)
            assert sent.status_code == 200, sent.text
            task = sent.json()['data']['task']['id']
            tightened = {**body, 'expected_version': 3, 'require_match': True}
            assert (await client.put(rules, headers=headers, json=tightened)).status_code == 200
            replay = await client.post(invite, headers=auth(actor, 'invite'), json=command)
            assert replay.json()['data']['task']['id'] == task

            experts = (await client.get(base + '/experts', headers=headers)).json()['data']
            qian = next(e for e in experts if e['username'] == 'expert.qian')
            updated = await client.patch(base + '/experts/' + qian['id'], headers=headers, json={
                'version': qian['version'], 'unit': '测试大学', 'title': '教授',
                'discipline_codes': ['0812'], 'keywords': ['盲审']})
            assert updated.status_code == 200, updated.text
            replace = f'/api/v1/expert-tasks/{task}:reassign'
            change = dict(expert_id=qian['id'], expected_expert_version=updated.json()['data']['version'],
                          expected_matching_version=3)
            assert (await client.post(replace, headers=headers, json=change)).status_code == 409
            assert (await queue())['reassignable_task']['id'] == task
            change['expected_matching_version'] = 4
            replaced = await client.post(replace, headers=headers, json=change)
            assert replaced.status_code == 200, replaced.text
            task = replaced.json()['data']['task']['id']
            expert = await login(client, 'expert.qian', runtime.seed_password)
            refused = await client.post(f'/api/v1/expert/tasks/{task}:reject', headers=auth(expert), json={'reason':'时间冲突'})
            assert refused.status_code == 200, refused.text
            retry = await queue()
            assert retry['needs_reassignment'] and retry['matching']['ready_at'] is None
            rows = await client.get(base + '/dispatch-candidates', headers=headers, params={'thesis_id': paper['id']})
            assert [r['expert_id'] for r in rows.json()['data'] if r['hard_allowed']] == [qian['id']]
