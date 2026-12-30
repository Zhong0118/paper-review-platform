"""College assignments through restricted API and database roles."""
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.db.rls_context import bind_candidate_identity, verified_access_claims
from scripts.acceptance_server import acceptance_environment
from tests.helpers import auth, login


@pytest.mark.asyncio
async def test_school_college_assignment_and_published_statistics():
    async with acceptance_environment("published") as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url="http://test") as client:
            admin = await login(client, "admin.system")
            school = await login(client, "school.wang")
            other = await login(client, "other.student")
            system = f"/api/v1/system/tenants/{school['user']['tenant_id']}/colleges"
            colleges = "/api/v1/school-admin/colleges"
            members = "/api/v1/school-admin/members"
            assert (await client.get(system, headers=auth(school))).status_code == 403
            assert (await client.get(colleges, headers=auth(other))).status_code == 403
            payload = {"name": " 数学学院 ", "external_id": " math "}
            headers = auth(admin, "add-math")
            assert (await client.post(system, headers=auth(school, "denied"), json=payload)).status_code == 403
            created = await client.post(system, headers=headers, json=payload)
            assert created.status_code == 200, created.text
            college = created.json()["data"]
            assert college == {"id": college["id"], "external_id": "math", "name": "数学学院", "is_root": False}
            assert (await client.post(system, headers=headers, json=payload)).json()["data"] == college
            for key, change in (("name", "物理学院"), ("external_id", "other")):
                assert (await client.post(system, headers=auth(admin, key), json={**payload, key: change})).status_code == 409
            rows = (await client.get(colleges, headers=auth(school))).json()["data"]
            assert rows[0]["is_root"] and rows[1:] == [college]
            assert (await client.get(system, headers=auth(admin))).json()["data"] == rows
            foreign_url = f"/api/v1/system/tenants/{other['user']['tenant_id']}/colleges"
            foreign = (await client.get(foreign_url, headers=auth(admin))).json()["data"][0]["id"]

            data = {"membership_type": "STUDENT", "username": "student.math", "display_name": "测试学生",
                    "external_id": "math-01", "password": "student-password"}
            for target, kind, expected in ((foreign, "STUDENT", 404), (college["id"], "SUPERVISOR", 422)):
                response = await client.post(members, headers=auth(school, kind), json={
                    **data, "organization_id": target, "membership_type": kind,
                })
                assert response.status_code == expected
            new = await client.post(members, headers=auth(school, "math-student"),
                                    json={**data, "organization_id": college["id"]})
            assert new.json()["data"]["organization_id"] == college["id"]

            listed = (await client.get(members, headers=auth(school))).json()["data"]
            student = next(m for m in listed if m["username"] == "student.lin")
            supervisor = next(m for m in listed if m["membership_type"] == "SUPERVISOR")
            assert student["organization_id"] == rows[0]["id"]
            staff = (await client.get(system.replace("/colleges", "/reviewers"), headers=auth(admin))).json()["data"][0]
            for actor, member, target in ((school, supervisor, college["id"]), (school, student, foreign),
                                          (admin, staff, college["id"])):
                async with runtime.session_factory() as session:
                    await bind_candidate_identity(session, verified_access_claims(actor["access_token"]))
                    with pytest.raises(DBAPIError) as denied:
                        await session.execute(text("""
                            UPDATE tenant_user_memberships SET organization_id = :target WHERE id = :member
                        """), {"target": target, "member": member["membership_id"]})
                    assert denied.value.orig.sqlstate == "42501"

            async def move(member, target):
                return await client.patch(f"{members}/{member['membership_id']}", headers=auth(school), json={
                    "display_name": member["display_name"], "expected_updated_at": member["updated_at"],
                    "organization_id": target,
                })

            assert (await move(supervisor, college["id"])).status_code == 422
            assert (await move(student, foreign)).status_code == 404
            contact = await client.patch(f"{members}/{student['membership_id']}", headers=auth(school), json={
                "display_name": student["display_name"], "expected_updated_at": student["updated_at"],
                "contact_email": "student@example.org",
            })
            student = contact.json()["data"]
            changed = await move(student, college["id"])
            assert changed.json()["data"]["organization_id"] == college["id"]
            assert changed.json()["data"]["contact_email"] == "student@example.org"
            assert (await move(student, rows[0]["id"])).json()["code"] == "VERSION_CONFLICT"
            edited = await client.patch(f"{members}/{student['membership_id']}", headers=auth(school), json={
                "display_name": student["display_name"], "expected_updated_at": changed.json()["data"]["updated_at"],
                "contact_email": None,
            })
            assert edited.json()["data"]["organization_id"] == college["id"]
            assert edited.json()["data"]["contact_email"] is None
            summary = await client.get("/api/v1/school-review/statistics", headers=auth(school))
            [row] = summary.json()["data"]["rows"]
            assert row["college_id"] == college["id"] and row["published"] == 1
