import json

import pytest
from httpx import AsyncClient

from tests.helpers import accepted_task, auth, login
from tests.test_review import VALID_DRAFT


@pytest.mark.asyncio
async def test_submit_moves_to_result_processing_and_publish(client: AsyncClient, seed):
    expert, student, task_id = await accepted_task(client, seed)
    school = await login(client, "school.wang", seed.password)
    queue = "/api/v1/school-review/result-queue"
    assert (await client.get(queue, headers=auth(school))).json()["data"] == []
    assert (await client.get(queue, headers=auth(expert))).status_code == 403
    submitted = await client.post(
        f"/api/v1/expert/tasks/{task_id}:submit-final",
        headers=auth(expert, idempotency="pub-sf"),
        json=VALID_DRAFT,
    )
    assert submitted.status_code == 200
    theses = await client.get("/api/v1/theses", headers=auth(student))
    thesis_id = theses.json()["data"][0]["id"]
    assert theses.json()["data"][0]["stage"] == "RESULT_PROCESSING"
    choices = (await client.get(queue, headers=auth(school))).json()["data"]
    assert choices == [{
        "id": thesis_id, "stage": "RESULT_PROCESSING", "allowed_actions": ["PUBLISH_RESULT"],
        "review_batch": {**{k: theses.json()["data"][0]["review_batch"][k] for k in ("id","name")}, "code": "2026-spring"},
        "current_version": {k: theses.json()["data"][0]["current_version"][k] for k in ("title","discipline_name")},
        "correction_state": None,
        "quality": {"total": 80, "outcome": "PASS", "check_codes": []},
    }]
    assert (await client.get(queue, params={"thesis_id": task_id}, headers=auth(school))).json()["data"] == []
    targeted = await client.get(queue, params={"thesis_id": thesis_id, "time_scope": "past_year"}, headers=auth(school))
    assert "X-Earlier-Pending" not in targeted.headers
    results = await client.get(f"/api/v1/school-review/theses/{thesis_id}/results", headers=auth(school))
    assert results.status_code == 200, results.text
    blob = json.dumps(results.json())
    assert "周明远" not in blob
    assert "expert.zhou" not in blob
    assert results.json()["data"]["items"][0]["alias"] == "E-001"
    before = await client.get(f"/api/v1/my/theses/{thesis_id}/published-result", headers=auth(student))
    assert before.status_code == 404
    school_thesis = await client.get(f"/api/v1/school-review/theses/{thesis_id}", headers=auth(school))
    assert "PUBLISH_RESULT" in school_thesis.json()["data"]["allowed_actions"]
    published = await client.post(
        f"/api/v1/school-review/theses/{thesis_id}:publish",
        headers=auth(school, idempotency="pub-1"),
        json={"version": theses.json()["data"][0]["version"]},
    )
    assert published.status_code == 200, published.text
    assert published.json()["data"]["stage"] == "COMPLETED"
    assert "PUBLISH_RESULT" not in published.json()["data"]["allowed_actions"]
    released = await client.get(queue, params={"thesis_id": thesis_id}, headers=auth(school))
    assert released.json()["data"] == [{**choices[0], "stage": "COMPLETED", "allowed_actions": []}]
    mine = await client.get(f"/api/v1/my/theses/{thesis_id}/published-result", headers=auth(student))
    assert mine.status_code == 200
    assert "周明远" not in mine.text
    assert mine.json()["data"]["total"] == 80
    supervisor = await login(client, "supervisor.zhao", seed.password)
    sup = await client.get(f"/api/v1/my/theses/{thesis_id}/published-result", headers=auth(supervisor))
    assert sup.status_code == 200
    other = await login(client, "other.student", seed.password)
    hidden = await client.get(f"/api/v1/my/theses/{thesis_id}/published-result", headers=auth(other))
    assert hidden.status_code == 404
