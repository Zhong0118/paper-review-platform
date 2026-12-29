from io import BytesIO
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from pypdf import PdfReader

from scripts.acceptance_server import acceptance_environment
from tests.helpers import attach_files, auth, create_draft, login
from tests.pdf_samples import pdf_bytes


def pdf_text(body):
    return "".join(page.extract_text() for page in PdfReader(BytesIO(body)).pages)


def test_legacy_report_without_snapshot_does_not_claim_a_format_or_title_check():
    from app.modules.thesis.check_pdf import render_check

    summary = {"id": str(uuid4()), "created_at": "2026-12-27T16:30:00+00:00", "current": False,
               "title": "", "version_no": 1, "auto_conclusion": "PASS", "title_status": None,
               "terms_version": None, "page_count": None, "format_issue_count": None}
    text = pdf_text(render_check(summary, {}, []))
    assert "2026-12-28 00:30:00" in text and "未记录题名" in text
    assert "未包含格式检查" in text and "未包含题名核对" in text


@pytest.mark.asyncio
async def test_student_report_history_is_scoped_and_retains_the_checked_version():
    async with acceptance_environment("operations") as runtime, AsyncClient(
        transport=ASGITransport(app=runtime.app), base_url="http://test"
    ) as client:
        student, school, other, expert = [
            await login(client, name, runtime.seed_password)
            for name in ("student.lin", "school.wang", "pilot.student", "expert.zhou")
        ]
        headers = auth(student)
        path = "/api/v1/school-admin/sensitive-terms"
        settings = await client.put(path, headers=auth(school), json={
            "expected_version": 0,
            "terms": [{"text": "待核词", "description": "校内备注"}, {"text": "隐藏词"},
                      {"text": "林知远"}, {"text": "赵 文 博"}],
            "format_rules": {"min_pages": 3},
        })
        assert settings.status_code == 200, settings.text
        draft = await create_draft(client, student, title="原始题名 <一> & 二")
        base = "/api/v1/theses/" + draft["id"]
        history = base + "/sensitive-checks"
        await attach_files(client, student, draft["id"],
                           anonymous_bytes=pdf_bytes("待核词 正文片段 林知远 赵 文 博"))
        detail = (await client.get(base, headers=headers)).json()["data"]
        version = detail["current_version"]
        payload = {"expected_version": detail["version"],
                   "file_id": next(f["file_id"] for f in version["files"] if f["purpose"] == "anonymous")}
        for _ in range(2):
            checked = await client.post(history, json=payload, headers=headers)
            assert checked.status_code == 200, checked.text
        first = (await client.get(history + "?limit=1", headers=headers)).json()["data"]
        assert first["total"] == 2 and len(first["items"]) == 1
        latest = first["items"][0]
        assert latest["current"] and latest["format_issue_count"] == 1
        assert latest["version_no"] == latest["page_count"] == latest["terms_version"] == 1
        previous = (await client.get(history + "?offset=1", headers=headers)).json()["data"]["items"][0]
        assert previous["id"] != latest["id"] and not previous["current"]
        report = f"{history}/{latest['id']}/report.pdf"
        for denied in (school, other, expert):
            for url in (history, report):
                assert (await client.get(url, headers=auth(denied))).status_code == 404
        assert (await client.get(f"{history}/{uuid4()}/report.pdf", headers=headers)).status_code == 404
        assert (await client.put(path, headers=auth(school), json={
            "expected_version": 1, "terms": [], "format_rules": {},
        })).status_code == 200
        assert not (await client.get(history, headers=headers)).json()["data"]["items"][0]["current"]
        edit = await client.patch(base, headers=headers, json={
            "title": "修改后的题名", "abstract": "修改摘要", "keywords": ["核对"],
            "discipline_code": version["discipline_code"], "discipline_name": version["discipline_name"],
            "expected_content_revision": version["content_revision"],
        })
        assert edit.status_code == 200, edit.text
        assert (await client.get(history, headers=headers)).json()["data"]["items"][0]["title"] == draft["current_version"]["title"]
        download = await client.get(report, headers=headers)
        assert download.status_code == 200 and download.headers["content-type"] == "application/pdf"
        assert "attachment" in download.headers["content-disposition"]
        assert download.headers["cache-control"] == "no-store"
        text = pdf_text(download.content)
        for included in ("历史", "原始题名", "<一>", "学生自查", "待核查", "待核词", "第 1 页", "格式提示", "3 页", "学生姓名"):
            assert included in text
        for private in ("校内备注", "隐藏词", "林知远", "赵文博", "正文片段", "修改后的题名"):
            assert private not in "".join(text.split())
