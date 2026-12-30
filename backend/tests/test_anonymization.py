from tests.pdf_samples import pdf_bytes
import pytest
from httpx import AsyncClient

from tests.helpers import attach_files, auth, create_draft, login, submit_current_draft, confirm_current_report


@pytest.mark.asyncio
async def test_failing_detection_returns_to_draft(client: AsyncClient, seed):
    student = await login(client, "student.lin", seed.password)
    thesis = await create_draft(client, student)
    await attach_files(
        client,
        student,
        thesis["id"],
        anonymous_name="20260042.pdf",
        anonymous_bytes=pdf_bytes("作者 林知远 学号 20260042 导师 赵文博"),
        anonymous_type="application/pdf",
    )
    res = await submit_current_draft(client,
        f"/api/v1/theses/{thesis['id']}:submit",
        headers=auth(student, idempotency="sub-fail"),
        json={"version": thesis["version"]},
    )
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    assert data["stage"] == "DRAFT"
    assert data["anonymization"]["auto_conclusion"] == "FAIL"
    assert data["anonymization"]["findings"]
    locations = {item["location"] for item in data["anonymization"]["findings"]}
    assert "filename" in locations or "body" in locations


@pytest.mark.asyncio
async def test_school_cannot_pass_failed_check(client: AsyncClient, seed):
    student = await login(client, "student.lin", seed.password)
    school = await login(client, "school.wang", seed.password)
    thesis = await create_draft(client, student)
    await attach_files(
        client,
        student,
        thesis["id"],
        anonymous_name="lin.pdf",
        anonymous_bytes=pdf_bytes("林知远 20260042"),
        anonymous_type="application/pdf",
    )
    submitted = await submit_current_draft(client,
        f"/api/v1/theses/{thesis['id']}:submit",
        headers=auth(student, idempotency="fail-pass"),
        json={"version": thesis["version"]},
    )
    assert submitted.json()["data"]["stage"] == "DRAFT"
    confirmed = await confirm_current_report(client,
        f"/api/v1/school-review/theses/{thesis['id']}:confirm-anonymization",
        headers=auth(school, idempotency="bad-pass"),
        json={"decision": "PASS", "version": submitted.json()["data"]["version"]},
    )
    assert confirmed.status_code in (409, 422)
    assert confirmed.json()["code"] in {"STATE_TRANSITION_DENIED", "ANONYMIZATION_FAILED"}
