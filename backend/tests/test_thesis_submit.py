import pytest
from httpx import AsyncClient

from tests.helpers import attach_files, auth, create_draft, login, submit_current_draft


@pytest.mark.asyncio
async def test_student_submit_pass_then_school_confirms(client: AsyncClient, seed, tmp_path, monkeypatch):
    monkeypatch.setenv("STORAGE_ROOT", str(tmp_path))
    student = await login(client, "student.lin", seed.password)
    school = await login(client, "school.wang", seed.password)
    thesis = await create_draft(client, student)
    await attach_files(client, student, thesis["id"])
    submitted = await submit_current_draft(client,
        f"/api/v1/theses/{thesis['id']}:submit",
        headers=auth(student, idempotency="sub-1"),
        json={"version": thesis["version"]},
    )
    assert submitted.status_code == 200, submitted.text
    body = submitted.json()["data"]
    assert body["stage"] == "PREPARING"
    assert all(event["created_at"] and "actor_id" not in event for event in body["recent_events"])
    assert "SUBMITTED" in {e["to_stage"] for e in body["recent_events"]}

    path = f"/api/v1/school-review/theses/{thesis['id']}"
    first = (await client.get(path, headers=auth(school))).json()["data"]["anonymization"]
    checked = await client.post(path + "/sensitive-checks", headers=auth(school), json={
        "expected_version": body["version"], "file_id": first["source_metadata"]["file_id"],
    })
    assert checked.status_code == 200, checked.text
    latest = checked.json()["data"]["report_id"]
    assert latest != first["report_id"]
    headers = auth(school, idempotency="cfm-1")
    approval = {"decision": "PASS", "version": body["version"], "reason": "内部核对记录", "expected_report_id": latest}
    confirmed = await client.post(path + ":confirm-anonymization", headers=headers, json=approval)
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["data"]["stage"] == "READY_FOR_DISPATCH"
    assert any(e["reason"] == "内部核对记录" for e in confirmed.json()["data"]["recent_events"])
    replay = await client.post(path + ":confirm-anonymization", headers=headers, json=approval)
    assert replay.status_code == 200 and replay.json()["data"] == confirmed.json()["data"]
    conflict = await client.post(path + ":confirm-anonymization", headers=headers, json={
        **approval, "expected_report_id": first["report_id"],
    })
    assert conflict.status_code == 409 and conflict.json()["code"] == "IDEMPOTENCY_CONFLICT"
    for path in ("/api/v1/theses", f"/api/v1/theses/{thesis['id']}"):
        own = await client.get(path, headers=auth(student))
        assert own.status_code == 200
        assert "内部核对记录" not in own.text


@pytest.mark.asyncio
async def test_idempotent_submit(client: AsyncClient, seed):
    student = await login(client, "student.lin", seed.password)
    thesis = await create_draft(client, student)
    await attach_files(client, student, thesis["id"])
    first = await submit_current_draft(client,
        f"/api/v1/theses/{thesis['id']}:submit",
        headers=auth(student, idempotency="same-key"),
        json={"version": thesis["version"]},
    )
    second = await submit_current_draft(client,
        f"/api/v1/theses/{thesis['id']}:submit",
        headers=auth(student, idempotency="same-key"),
        json={"version": thesis["version"]},
    )
    assert first.status_code == 200
    assert second.status_code == 200
    assert first.json()["data"]["current_version"]["id"] == second.json()["data"]["current_version"]["id"]


@pytest.mark.asyncio
async def test_cannot_delete_after_submit(client: AsyncClient, seed):
    student = await login(client, "student.lin", seed.password)
    thesis = await create_draft(client, student)
    await attach_files(client, student, thesis["id"])
    submitted = await submit_current_draft(client,
        f"/api/v1/theses/{thesis['id']}:submit",
        headers=auth(student, idempotency="del-1"),
        json={"version": thesis["version"]},
    )
    assert submitted.status_code == 200
    deleted = await client.delete(f"/api/v1/theses/{thesis['id']}", headers={**auth(student), "If-Draft-Revision": thesis["current_version"]["content_revision"]})
    assert deleted.status_code in (409, 422)
    assert deleted.json()["code"] in {"STATE_TRANSITION_DENIED", "VALIDATION_FAILED"}


@pytest.mark.asyncio
async def test_withdraw_before_dispatch_returns_draft(client: AsyncClient, seed):
    student = await login(client, "student.lin", seed.password)
    thesis = await create_draft(client, student)
    await attach_files(client, student, thesis["id"])
    submitted = await submit_current_draft(client,
        f"/api/v1/theses/{thesis['id']}:submit",
        headers=auth(student, idempotency="wd-1"),
        json={"version": thesis["version"]},
    )
    withdrawn = await client.post(
        f"/api/v1/theses/{thesis['id']}:withdraw",
        headers=auth(student, idempotency="wd-2"),
        json={"version": submitted.json()["data"]["version"], "reason": "修改匿名版"},
    )
    assert withdrawn.status_code == 200
    assert withdrawn.json()["data"]["stage"] == "DRAFT"
    assert withdrawn.json()["data"]["return_reason"] == "修改匿名版"
    assert withdrawn.json()["data"]["current_version"]["is_editable"] is True
