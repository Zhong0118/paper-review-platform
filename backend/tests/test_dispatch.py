import json

import pytest
from httpx import AsyncClient

from tests.helpers import assignment_payload, auth, login, ready_thesis


@pytest.mark.asyncio
async def test_confirm_dispatch_creates_round_without_changing_stage(client: AsyncClient, seed):
    _student, school, thesis = await ready_thesis(client, seed)
    res = await client.post(
        f"/api/v1/school-review/theses/{thesis['id']}:confirm-dispatch",
        headers=auth(school, idempotency="cd-1"),
        json={"version": thesis["version"]},
    )
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    assert data["stage"] == "READY_FOR_DISPATCH"
    assert data["round"]["status"] == "CREATED"
    again = await client.post(
        f"/api/v1/school-review/theses/{thesis['id']}:confirm-dispatch",
        headers=auth(school, idempotency="cd-1"),
        json={"version": thesis["version"]},
    )
    assert again.json()["data"]["round"]["id"] == data["round"]["id"]


@pytest.mark.asyncio
async def test_first_assign_moves_under_review_and_accept_acl(client: AsyncClient, seed):
    student, school, thesis = await ready_thesis(client, seed)
    platform = await login(client, "platform.chen", seed.password)
    expert_user = await login(client, "expert.zhou", seed.password)
    await client.post(
        f"/api/v1/school-review/theses/{thesis['id']}:confirm-dispatch",
        headers=auth(school, idempotency="cd-2"),
        json={"version": thesis["version"]},
    )
    zhou = await assignment_payload(client, platform, thesis["id"], "expert.zhou")
    assigned = await client.post(
        f"/api/v1/platform-review/theses/{thesis['id']}:assign",
        headers=auth(platform, idempotency="as-1"),
        json=zhou,
    )
    assert assigned.status_code == 200, assigned.text
    assert assigned.json()["data"]["stage"] == "UNDER_REVIEW"
    assert assigned.json()["data"]["anonymization"]["findings"] == []
    assert assigned.json()["data"]["anonymization"]["source_metadata"] is None
    task_id = assigned.json()["data"]["task"]["id"]
    accepted = await client.post(f"/api/v1/expert/tasks/{task_id}:accept", headers=auth(expert_user, idempotency="ac-1"))
    assert accepted.status_code == 200
    materials = await client.get(f"/api/v1/expert/tasks/{task_id}/materials", headers=auth(expert_user))
    assert materials.status_code == 200
    anon = next(f for f in materials.json()["data"]["files"] if f["purpose"] == "anonymous")
    ok_dl = await client.post(f"/api/v1/files/{anon['file_id']}:authorize-download", headers=auth(expert_user))
    assert ok_dl.status_code == 200
    detail = await client.get(f"/api/v1/theses/{thesis['id']}", headers=auth(student))
    original = next(f for f in detail.json()["data"]["current_version"]["files"] if f["purpose"] == "original")
    bad = await client.post(f"/api/v1/files/{original['file_id']}:authorize-download", headers=auth(expert_user))
    assert bad.status_code == 404


@pytest.mark.asyncio
async def test_reject_then_reassign_new_task(client: AsyncClient, seed):
    _student, school, thesis = await ready_thesis(client, seed)
    platform = await login(client, "platform.chen", seed.password)
    zhou_user = await login(client, "expert.zhou", seed.password)
    qian_user = await login(client, "expert.qian", seed.password)
    await client.post(
        f"/api/v1/school-review/theses/{thesis['id']}:confirm-dispatch",
        headers=auth(school, idempotency="cd-3"),
        json={"version": thesis["version"]},
    )
    zhou = await assignment_payload(client, platform, thesis["id"], "expert.zhou")
    first = await client.post(
        f"/api/v1/platform-review/theses/{thesis['id']}:assign",
        headers=auth(platform, idempotency="as-2"),
        json=zhou,
    )
    task_id = first.json()["data"]["task"]["id"]
    rejected = await client.post(
        f"/api/v1/expert/tasks/{task_id}:reject",
        headers=auth(zhou_user, idempotency="rj-1"),
        json={"reason": "方向不匹配"},
    )
    assert rejected.status_code == 200
    assert rejected.json()["data"]["status"] == "REJECTED"
    assign_url = f"/api/v1/platform-review/theses/{thesis['id']}:assign"
    qian = await assignment_payload(client, platform, thesis["id"], "expert.qian")
    assert (await client.post(assign_url, headers=auth(platform), json=qian)).status_code == 409
    current = await assignment_payload(client, platform, thesis["id"], "expert.zhou")
    dup = await client.post(assign_url, headers=auth(platform, idempotency="as-dup"), json=current)
    assert dup.status_code == 200, dup.text
    assert dup.json()["data"]["task"]["id"] != task_id
    second = dup.json()["data"]["task"]["id"]
    rejected = await client.post(
        f"/api/v1/expert/tasks/{second}:reject", headers=auth(zhou_user), json={"reason": "时间冲突"},
    )
    assert rejected.status_code == 200
    replay = await client.post(assign_url, headers=auth(platform, "as-dup"), json=current)
    assert replay.json()["data"]["task"]["id"] == second
    stale = await client.post(assign_url, headers=auth(platform, "as-stale"), json=current)
    assert stale.status_code == 409 and "VERSION_CONFLICT" in stale.text
    refreshed = await assignment_payload(client, platform, thesis["id"], "expert.zhou")
    resent = await client.post(assign_url, headers=auth(platform, "as-new"), json=refreshed)
    assert resent.status_code == 200 and resent.json()["data"]["task"]["id"] != second


@pytest.mark.asyncio
async def test_school_progress_hides_expert_identity(client: AsyncClient, seed):
    _student, school, thesis = await ready_thesis(client, seed)
    platform = await login(client, "platform.chen", seed.password)
    await client.post(
        f"/api/v1/school-review/theses/{thesis['id']}:confirm-dispatch",
        headers=auth(school, idempotency="cd-4"),
        json={"version": thesis["version"]},
    )
    zhou = await assignment_payload(client, platform, thesis["id"], "expert.zhou")
    await client.post(
        f"/api/v1/platform-review/theses/{thesis['id']}:assign",
        headers=auth(platform, idempotency="as-4"),
        json=zhou,
    )
    progress = await client.get(
        f"/api/v1/school-review/theses/{thesis['id']}/progress",
        headers=auth(school),
    )
    assert progress.status_code == 200
    blob = json.dumps(progress.json())
    assert "周明远" not in blob
    assert "expert.zhou" not in blob
    assert "expert_id" not in blob
    assert progress.json()["data"]["invited_count"] == 1
    assert progress.json()["data"]["submitted_count"] == 0
    assert progress.json()["data"]["tasks"][0]["alias"] == "T-001"
    listed = await client.get("/api/v1/school-review/progress", headers=auth(school))
    assert listed.status_code == 200, listed.text
    assert listed.json()["data"]["totals"]["reviewing"] == 1
    assert listed.json()["data"]["items"][0]["tasks"][0]["alias"] == "T-001"
    assert "周明远" not in listed.text
    platform_denied = await client.get("/api/v1/school-review/progress", headers=auth(platform))
    assert platform_denied.status_code in (403, 404)


@pytest.mark.asyncio
async def test_school_progress_waiting_before_assign(client: AsyncClient, seed):
    _student, school, thesis = await ready_thesis(client, seed)
    await client.post(
        f"/api/v1/school-review/theses/{thesis['id']}:confirm-dispatch",
        headers=auth(school, idempotency="cd-wait"),
        json={"version": thesis["version"]},
    )
    listed = await client.get("/api/v1/school-review/progress", headers=auth(school))
    assert listed.json()["data"]["totals"]["waiting"] == 1
    assert listed.json()["data"]["items"][0]["tasks"] == []
    assert listed.json()["data"]["totals"]["overdue"] is None
    assert listed.json()["data"]["overdue_status"] == "NOT_CONFIGURED"


@pytest.mark.asyncio
async def test_wrong_role_and_tenant_and_stage(client: AsyncClient, seed):
    student, school, thesis = await ready_thesis(client, seed)
    platform = await login(client, "platform.chen", seed.password)
    other = await login(client, "other.student", seed.password)
    res = await client.post(
        f"/api/v1/platform-review/theses/{thesis['id']}:assign",
        headers=auth(school, idempotency="nope"),
        json={"expert_id": "00000000-0000-0000-0000-000000000001", "expected_thesis_version": thesis["version"], "expected_expert_version": 1},
    )
    assert res.status_code == 403
    hidden = await client.get(
        f"/api/v1/platform-review/dispatch-candidates?thesis_id={thesis['id']}",
        headers=auth(other),
    )
    assert hidden.status_code in (403, 404)
    draft = await client.post("/api/v1/theses", headers=auth(student), json={
        "title": "第二篇应失败",
        "abstract": "x",
        "discipline_code": "0812",
        "discipline_name": "计算机科学与技术",
        "keywords": ["a"],
    })
    # unique constraint may 409; if 200 unexpected
    if draft.status_code == 200:
        bad_stage = await client.post(
            f"/api/v1/school-review/theses/{draft.json()['data']['id']}:confirm-dispatch",
            headers=auth(school, idempotency="bad-stage"),
            json={"version": 1},
        )
        assert bad_stage.status_code in (409, 422)
    else:
        unready = await client.post(
            f"/api/v1/school-review/theses/{thesis['id']}:confirm-dispatch",
            headers=auth(school, idempotency="ok"),
            json={"version": thesis["version"]},
        )
        assert unready.status_code == 200
        # assigning from other tenant id
        missing = await client.post(
            f"/api/v1/platform-review/theses/{thesis['id']}:assign",
            headers=auth(platform, idempotency="cross"),
            json={"expert_id": "00000000-0000-0000-0000-000000000099", "expected_thesis_version": thesis["version"], "expected_expert_version": 1},
        )
        assert missing.status_code in (404, 409, 422)


@pytest.mark.asyncio
async def test_unaccepted_expert_cannot_read_anonymous(client: AsyncClient, seed):
    _student, school, thesis = await ready_thesis(client, seed)
    platform = await login(client, "platform.chen", seed.password)
    expert_user = await login(client, "expert.zhou", seed.password)
    await client.post(
        f"/api/v1/school-review/theses/{thesis['id']}:confirm-dispatch",
        headers=auth(school, idempotency="cd-5"),
        json={"version": thesis["version"]},
    )
    zhou = await assignment_payload(client, platform, thesis["id"], "expert.zhou")
    assigned = await client.post(
        f"/api/v1/platform-review/theses/{thesis['id']}:assign",
        headers=auth(platform, idempotency="as-5"),
        json=zhou,
    )
    task_id = assigned.json()["data"]["task"]["id"]
    materials = await client.get(f"/api/v1/expert/tasks/{task_id}/materials", headers=auth(expert_user))
    assert materials.status_code == 404


async def test_school_intake_distinguishes_sent_round_and_omits_materials(client, seed):
    from tests.helpers import create_draft

    student, school, thesis = await ready_thesis(client, seed)
    foreign = await login(client, "other.student", seed.password)
    await create_draft(client, foreign)
    queue = "/api/v1/school-review/preparation-queue"
    detail = "/api/v1/school-review/theses/" + thesis["id"]

    async def get_row():
        response = await client.get(queue + "?time_scope=past_year", headers=auth(school))
        assert response.status_code == 200, response.text
        assert response.headers["X-Time-Scope"] == "past_year"
        [item] = response.json()["data"]
        assert item["id"] == thesis["id"]
        assert item["review_batch"]["id"] == thesis["review_batch"]["id"]
        assert item["updated_at"] and item["student"]["student_no"] == "20260042"
        assert set(item["current_version"]) == {"id", "title", "discipline_code", "discipline_name", "school_program"}
        assert item["checked_version_no"] == 1
        assert item["version_no"] == (2 if item["stage"] == "DRAFT" else 1)
        assert item["anonymization"] == {"auto_conclusion": "PASS"}
        assert not {"recent_events", "allowed_actions", "return_reason"}.intersection(item)
        return item

    assert (await client.get(queue, headers=auth(student))).status_code == 403
    assert not (await get_row())["dispatch_confirmed"]
    sent = await client.post(detail + ":confirm-dispatch", headers=auth(school, "send"),
                             json={"version": thesis["version"]})
    assert sent.status_code == 200
    current = (await client.get(detail, headers=auth(school))).json()["data"]
    assert current["dispatch_confirmed"] and "CONFIRM_DISPATCH" not in current["allowed_actions"]
    assert (await get_row())["dispatch_confirmed"]
    closeout = "/api/v1/school-admin/batches/" + thesis["review_batch"]["id"] + "/closeout"
    [unpublished] = (await client.get(closeout, headers=auth(school))).json()["data"]["unpublished"]
    assert unpublished["dispatch_confirmed"]
    withdrawn = await client.post("/api/v1/theses/" + thesis["id"] + ":withdraw", headers=auth(student),
                                  json={"version": thesis["version"], "reason": "重新核对"})
    assert withdrawn.status_code == 200
    draft = await get_row()
    assert draft["stage"] == "DRAFT" and not draft["dispatch_confirmed"]
    [unpublished] = (await client.get(closeout, headers=auth(school))).json()["data"]["unpublished"]
    assert not unpublished["dispatch_confirmed"]
