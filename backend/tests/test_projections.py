import pytest
from httpx import AsyncClient

from tests.helpers import assignment_payload, auth, create_draft, login, ready_thesis


@pytest.mark.asyncio
async def test_me_eligibility_has_student_identity(client: AsyncClient, seed):
    student = await login(client, "student.lin", seed.password)
    res = await client.get("/api/v1/me/eligibility", headers=auth(student))
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    assert data["eligible"] is True
    assert data["batch_status"] == "OPEN"
    assert data["student_no"] == "20260042"
    assert data["student_name"] == "林知远"
    assert data["tenant_name"]
    assert data["batch_name"]
    assert data["active_thesis_id"] is None


@pytest.mark.asyncio
async def test_eligibility_finds_only_the_students_active_paper_outside_the_list_window(client, monkeypatch):
    from datetime import timedelta

    from app.shared import time_scope

    student = await login(client, "student.lin")
    owner = auth(student)
    draft = await create_draft(client, student)
    future = time_scope.utc_now() + timedelta(days=370)
    monkeypatch.setattr(time_scope, "utc_now", lambda: future)
    assert (await client.get("/api/v1/theses?time_scope=past_year", headers=owner)).json()["data"] == []
    path = "/api/v1/me/eligibility"
    assert (await client.get(path, headers=owner)).json()["data"]["active_thesis_id"] == draft["id"]
    other = auth(await login(client, "other.student"))
    assert (await client.get(path, headers=other)).json()["data"]["active_thesis_id"] is None
    assert (await client.delete(f"/api/v1/theses/{draft['id']}", headers={**owner, "If-Draft-Revision": draft["current_version"]["content_revision"]})).status_code == 200
    assert (await client.get(path, headers=owner)).json()["data"]["active_thesis_id"] is None


@pytest.mark.asyncio
async def test_new_student_without_a_batch_can_read_but_not_create(client, seed):
    school = await login(client, "school.wang", seed.password)
    assert (await client.get("/api/v1/me/eligibility", headers=auth(school))).status_code == 403
    member = await client.post("/api/v1/school-admin/members", headers=auth(school, "add-student"), json={
        "username": "new.student", "membership_type": "STUDENT", "display_name": "贺青",
        "external_id": "TEST202622", "password": seed.password,
    })
    assert member.status_code == 200, member.text
    student = await login(client, "new.student", seed.password)
    res = await client.get("/api/v1/me/eligibility", headers=auth(student))
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    assert data["eligible"] is False and data["status"] == "UNASSIGNED"
    assert data["batch_id"] is None and data["batch_status"] is None
    assert data["batch_code"] is None
    assert data["student_no"] == "TEST202622" and data["student_name"] == "贺青"
    assert (await client.get("/api/v1/theses", headers=auth(student))).json()["data"] == []
    blocked = await client.post("/api/v1/theses", headers=auth(student), json={
        "title": "未分配的学生", "abstract": "", "discipline_code": "0812",
        "discipline_name": "计算机科学与技术", "keywords": ["盲审"],
    })
    assert blocked.status_code == 403


@pytest.mark.asyncio
async def test_school_thesis_projection_includes_student_identity(client: AsyncClient, seed):
    _student, school, thesis = await ready_thesis(client, seed)
    res = await client.get(f"/api/v1/school-review/theses/{thesis['id']}", headers=auth(school))
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["student"]["name"] == "林知远"
    assert data["student"]["student_no"] == "20260042"
    assert "CONFIRM_ANONYMIZATION" not in data["allowed_actions"]
    assert "CONFIRM_DISPATCH" in data["allowed_actions"]


@pytest.mark.asyncio
async def test_expert_task_list_has_anonymous_title_not_author(client: AsyncClient, seed):
    _student, school, thesis = await ready_thesis(client, seed)
    platform = await login(client, "platform.chen", seed.password)
    expert_user = await login(client, "expert.zhou", seed.password)
    await client.post(
        f"/api/v1/school-review/theses/{thesis['id']}:confirm-dispatch",
        headers=auth(school, idempotency="cd-ui-1"),
        json={"version": thesis["version"]},
    )
    zhou = await assignment_payload(client, platform, thesis["id"], "expert.zhou")
    assigned = await client.post(
        f"/api/v1/platform-review/theses/{thesis['id']}:assign",
        headers=auth(platform, idempotency="as-ui-1"),
        json=zhou,
    )
    assert assigned.status_code == 200
    tasks = await client.get("/api/v1/expert/tasks", headers=auth(expert_user))
    blob = tasks.text
    assert "林知远" not in blob
    assert "20260042" not in blob
    row = tasks.json()["data"][0]
    assert row["anonymous_title"]
    assert row["discipline_name"]
    assert "ACCEPT_TASK" in row["allowed_actions"]
    assert "REJECT_TASK" in row["allowed_actions"]
