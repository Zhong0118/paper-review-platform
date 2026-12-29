import pytest
from httpx import AsyncClient

from tests.helpers import auth, login, published_thesis


@pytest.mark.asyncio
async def test_student_files_objection_after_publish(client: AsyncClient, seed, db_session):
    student, school, thesis_id = await published_thesis(client, seed)
    ready = await client.get("/api/v1/theses", headers=auth(student))
    assert "VIEW_RESULT" in ready.json()["data"][0]["allowed_actions"]
    assert "SUBMIT_OBJECTION" in ready.json()["data"][0]["allowed_actions"]
    for invalid in ({"reason": "  "}, {}, {"reason": 3}):
        response = await client.post(f"/api/v1/my/theses/{thesis_id}/objections",
                                     headers=auth(student), json=invalid)
        assert response.status_code == 422
        assert response.json()["code"] == "VALIDATION_FAILED"
    created = await client.post(
        f"/api/v1/my/theses/{thesis_id}/objections",
        headers=auth(student, idempotency="obj-1"),
        json={"reason": "对实验数据判断有疑问", "request": "请学校复核评语依据"},
    )
    assert created.status_code == 200, created.text
    assert created.json()["data"]["publication_no"] == 1
    theses = await client.get("/api/v1/theses", headers=auth(student))
    assert theses.json()["data"][0]["stage"] == "COMPLETED"
    assert "VIEW_RESULT" in theses.json()["data"][0]["allowed_actions"]
    assert "SUBMIT_OBJECTION" not in theses.json()["data"][0]["allowed_actions"]
    dup = await client.post(
        f"/api/v1/my/theses/{thesis_id}/objections",
        headers=auth(student, idempotency="obj-2"),
        json={"reason": "再提一条"},
    )
    assert dup.status_code == 409
    # A later batch must not duplicate, rename or hide the original objection.
    from datetime import datetime, timezone
    from uuid import UUID
    from app.modules.tenant.models import ReviewBatch
    from app.modules.thesis.models import Thesis
    from app.modules.user.models import StudentEligibility

    thesis = await db_session.get(Thesis, UUID(thesis_id))
    batch = ReviewBatch(tenant_id=thesis.tenant_id, code="next-batch", name="下批")
    db_session.add(batch)
    await db_session.flush()
    db_session.add(StudentEligibility(
        tenant_id=thesis.tenant_id, student_membership_id=thesis.student_membership_id,
        review_batch_id=batch.id, student_name="下批姓名", student_no="NEXT",
        source_version="test", source_updated_at=datetime.now(timezone.utc),
    ))
    await db_session.flush()
    listed = await client.get("/api/v1/school-review/objections", headers=auth(school))
    assert listed.status_code == 200
    batch = (await client.get(f"/api/v1/school-review/theses/{thesis_id}",headers=auth(school))).json()["data"]["review_batch"]["id"]
    closeout_url = f"/api/v1/school-admin/batches/{batch}/closeout"
    work = (await client.get(closeout_url,headers=auth(school))).json()["data"]
    assert [item["id"] for item in work["objections"]] == [listed.json()["data"][0]["id"]]
    obj_id = listed.json()["data"][0]["id"]
    assert len(listed.json()["data"]) == 1
    assert listed.json()["data"][0]["thesis_title"] == ready.json()["data"][0]["current_version"]["title"]
    assert listed.json()["data"][0]["student_name"] == "林知远"
    assert listed.json()["data"][0]["publication_no"] == 1
    invalid = await client.post(f"/api/v1/school-review/objections/{obj_id}:record-resolution",
                                headers=auth(school), json={"channel": "ONLINE", "conclusion": "　 "})
    assert invalid.status_code == 422
    await client.post(f"/api/v1/school-review/objections/{obj_id}:start", headers=auth(school, idempotency="st-1"))
    resolved = await client.post(
        f"/api/v1/school-review/objections/{obj_id}:record-resolution",
        headers=auth(school, idempotency="rs-1"),
        json={"channel": "OFFLINE", "conclusion": "维持原结果，已线下说明"},
    )
    assert resolved.json()["data"]["status"] == "RESOLVED"
    assert resolved.json()["data"]["publication_no"] == 1
    assert not (await client.get(closeout_url,headers=auth(school))).json()["data"]["objections"]
    mine = await client.get(f"/api/v1/my/theses/{thesis_id}/objections", headers=auth(student))
    assert mine.json()["data"][0]["conclusion"] == "维持原结果，已线下说明"
    assert mine.json()["data"][0]["publication_no"] == 1
    assert "周明远" not in mine.text
    retry = await client.post(f"/api/v1/my/theses/{thesis_id}/objections",
                              headers=auth(student, "obj-1"),
                              json={"reason": "对实验数据判断有疑问", "request": "请学校复核评语依据"})
    assert retry.status_code == 200 and retry.json()["data"] == mine.json()["data"][0]
    conflict = await client.post(f"/api/v1/my/theses/{thesis_id}/objections",
                                 headers=auth(student, "obj-1"), json={"reason": "换了一项诉求"})
    assert conflict.status_code == 409 and conflict.json()["code"] == "IDEMPOTENCY_CONFLICT"
    from app.modules.audit.models import AuditEvent, IdempotencyKey
    from sqlalchemy import select
    receipt = await db_session.scalar(select(IdempotencyKey).where(IdempotencyKey.key == "obj-1"))
    assert receipt.response_body == {"id": obj_id}
    audit = await db_session.scalar(select(AuditEvent).where(
        AuditEvent.action == "create_objection", AuditEvent.object_id == obj_id))
    assert audit.detail["publication_no"] == 1 and audit.detail["publication_id"]
    assert set(audit.detail) == {"publication_no", "publication_id"}
    other = await login(client, "other.student", seed.password)
    hidden = await client.get(f"/api/v1/my/theses/{thesis_id}/objections", headers=auth(other))
    assert hidden.status_code == 404


@pytest.mark.asyncio
async def test_school_cannot_read_unbound_or_other_schools_objection_publication(client, seed, db_session):
    from uuid import UUID
    from app.modules.result.objection_models import Objection
    from app.modules.thesis.models import Thesis
    from tests.test_system_operations import TENANT

    student, school, tid = await published_thesis(client, seed)
    obj = await client.post(f"/api/v1/my/theses/{tid}/objections", headers=auth(student, "source"),
                            json={"reason": "核对公开意见"})
    path = f"/api/v1/school-review/objections/{obj.json()['data']['id']}/publication"
    admin = await login(client, "admin.system", seed.password)
    created = await client.post("/api/v1/system/tenants", headers=auth(admin, "other"), json=TENANT)
    assert created.status_code == 200, created.text
    other = await login(client, TENANT["reviewer"]["username"], TENANT["reviewer"]["password"])
    assert (await client.get(path, headers=auth(school))).status_code == 200
    assert (await client.get(path, headers=auth(other))).status_code == 404

    thesis = await db_session.get(Thesis, UUID(tid))
    for number in (None, 99):
        legacy = Objection(tenant_id=thesis.tenant_id, thesis_id=thesis.id, status="RESOLVED",
                           student_membership_id=thesis.student_membership_id, publication_no=number,
                           reason="无法关联发布的历史记录")
        db_session.add(legacy)
        await db_session.flush()
        hidden = await client.get(f"/api/v1/school-review/objections/{legacy.id}/publication",
                                  headers=auth(school), params={"publication_no": 1})
        assert hidden.status_code == 404 and hidden.json()["code"] == "RESOURCE_NOT_FOUND"


@pytest.mark.asyncio
async def test_open_objection_unique_per_thesis(client: AsyncClient, db_session, seed):
    from uuid import UUID

    from sqlalchemy.exc import IntegrityError

    from app.modules.result.objection_models import Objection
    from app.modules.thesis.models import Thesis

    student, _school, thesis_id = await published_thesis(client, seed)
    del student
    thesis = await db_session.get(Thesis, UUID(thesis_id))
    assert thesis is not None
    db_session.add(
        Objection(
            tenant_id=thesis.tenant_id,
            thesis_id=thesis.id,
            student_membership_id=thesis.student_membership_id,
            reason="第一条未办结",
            status="SUBMITTED",
        )
    )
    await db_session.flush()
    db_session.add(
        Objection(
            tenant_id=thesis.tenant_id,
            thesis_id=thesis.id,
            student_membership_id=thesis.student_membership_id,
            reason="第二条并发",
            status="PROCESSING",
        )
    )
    with pytest.raises(IntegrityError):
        await db_session.flush()


@pytest.mark.asyncio
async def test_concurrent_objection_writes_preserve_one_public_conclusion():
    import asyncio
    from httpx import ASGITransport
    from scripts.acceptance_server import acceptance_environment

    async with acceptance_environment("published") as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url="http://test") as client:
            student = await login(client, "student.lin", runtime.seed_password)
            school = await login(client, "school.wang", runtime.seed_password)
            url = f"/api/v1/my/theses/{runtime.thesis_id}/objections"
            replies = await asyncio.gather(*(
                client.post(url, json={"reason": reason}, headers=auth(student))
                for reason in ("复核评分", "复核意见")
            ))
            assert sorted(reply.status_code for reply in replies) == [200, 409]
            objection = next(reply.json()["data"] for reply in replies if reply.status_code == 200)
            resolve = f"/api/v1/school-review/objections/{objection['id']}:record-resolution"
            replies = await asyncio.gather(*(
                client.post(resolve, json={"channel": "ONLINE", "conclusion": message}, headers=auth(school))
                for message in ("答复甲", "答复乙")
            ))
            assert sorted(reply.status_code for reply in replies) == [200, 409]
            winner = next(reply.json()["data"] for reply in replies if reply.status_code == 200)
            assert (await client.get(url, headers=auth(student))).json()["data"][0] == winner
