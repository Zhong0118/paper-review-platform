from tests.helpers import auth, create_draft, login


async def test_closeout_scopes_work_to_requested_school_batch(client, seed):
    student = await login(client, "student.lin", seed.password)
    other = await login(client, "other.student", seed.password)
    school = await login(client, "school.wang", seed.password)
    mine = await create_draft(client, student)
    foreign = await create_draft(client, other)
    def url(draft):
        return f"/api/v1/school-admin/batches/{draft['review_batch']['id']}/closeout"
    response = await client.get(url(mine), headers=auth(school))
    assert response.status_code == 200
    groups = response.json()["data"]
    assert [r["thesis_id"] for r in groups["unpublished"]] == [mine["id"]]
    assert groups["objections"] == groups["corrections"] == []
    assert (await client.get(url(foreign), headers=auth(school))).status_code == 404
    assert (await client.get(url(mine), headers=auth(student))).status_code == 403

    pdf_url = f"/api/v1/school-review/theses/{foreign['id']}/published-review.pdf"
    assert (await client.get(pdf_url, headers=auth(school))).status_code == 404
    stopped = await client.post(f"/api/v1/school-review/theses/{mine['id']}:terminate",
                                headers=auth(school, "closeout-terminate"),
                                json={"version":mine["version"], "reason":"虚构批次终止",
                                      "expected_content_revision":mine["current_version"]["content_revision"]})
    assert stopped.status_code == 200
    assert (await client.get(url(mine), headers=auth(school))).json()["data"]["unpublished"] == []


async def test_closeout_distinguishes_missing_drafts_from_paused_or_inactive_students(client):
    school = await login(client, "school.wang")
    student = await login(client, "student.lin")
    batches = (await client.get("/api/v1/school-admin/batches", headers=auth(school))).json()["data"]
    root = "/api/v1/school-admin/batches/" + batches[0]["id"]
    eligibility = (await client.get(root + "/eligibilities", headers=auth(school))).json()["data"][0]

    async def missing():
        response = await client.get(root + "/closeout", headers=auth(school))
        assert response.status_code == 200, response.text
        return response.json()["data"]["not_started"]

    expected = [{key: eligibility[key] for key in ("student_name", "student_no", "supervisor_name")}]
    assert await missing() == expected
    draft = await create_draft(client, student)
    assert await missing() == []
    assert (await client.delete("/api/v1/theses/" + draft["id"], headers={**auth(student), "If-Draft-Revision": draft["current_version"]["content_revision"]})).status_code == 200
    assert await missing() == expected
    url = "/api/v1/school-admin/eligibilities/" + eligibility["id"]
    assert (await client.post(url + ":suspend", headers=auth(school, "pause"))).status_code == 200
    assert await missing() == []
    assert (await client.post(url + ":resume", headers=auth(school, "resume"))).status_code == 200
    assert await missing() == expected
    member = "/api/v1/school-admin/members/" + eligibility["student_membership_id"]
    assert (await client.post(member + ":disable", headers=auth(school, "disable"))).status_code == 200
    assert await missing() == []
