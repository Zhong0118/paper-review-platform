import os
from pathlib import Path
import selectors
import signal
import socket
import subprocess
import sys
import time

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import create_engine, text

from tests.conftest import _test_url


def schema_names() -> set[str]:
    engine = create_engine(_test_url().replace("+asyncpg", "+psycopg"))
    try:
        with engine.connect() as conn:
            return set(
                conn.execute(
                    text(
                        "SELECT schema_name FROM information_schema.schemata "
                        "WHERE schema_name LIKE 'test\\_%' ESCAPE '\\'"
                    )
                ).scalars()
            )
    finally:
        engine.dispose()


def test_database_target_rejects_non_test_host_or_port():
    from scripts.acceptance_server import validate_database_target

    assert (
        validate_database_target("postgresql+asyncpg://user:secret@127.0.0.1:5433/paper_review")
        == "postgresql+asyncpg://user:secret@127.0.0.1:5433/paper_review_test"
    )
    with pytest.raises(ValueError, match="5433"):
        validate_database_target("postgresql+asyncpg://user:secret@127.0.0.1:5432/paper_review")
    with pytest.raises(ValueError, match="loopback"):
        validate_database_target("postgresql+asyncpg://user:secret@db.example:5433/paper_review")


def test_direct_pytest_guards_both_urls_before_connecting(monkeypatch):
    from tests import conftest

    base = "postgresql+asyncpg://user:secret@localhost:5433/"
    settings = conftest.get_settings().model_copy(update={"database_url": base + "paper_review"})
    monkeypatch.setattr(conftest, "get_settings", lambda: settings)
    assert conftest._admin_url() == base + "postgres"
    assert conftest._test_url() == base + "paper_review_test"

    for bad in ("localhost:5432/db", "remote.example:5433/db", "localhost:5433/db?host=remote.example"):
        settings.database_url = "postgresql+asyncpg://user:secret@" + bad
        for resolve in (conftest._admin_url, conftest._test_url):
            with pytest.raises(ValueError) as error:
                resolve()
            assert "secret" not in str(error.value)

    settings.database_url = base + "paper_review"
    settings.migration_database_url = base + "paper_review"
    with pytest.raises(ValueError, match="paper_review_test"):
        conftest._admin_url()


@pytest.mark.parametrize("port", [0, 1023, 65536])
def test_port_rejects_values_outside_unprivileged_range(port: int):
    from scripts.acceptance_server import validate_port

    with pytest.raises(ValueError, match="1024.*65535"):
        validate_port(port)


def test_cli_defaults_to_empty_scenario():
    from scripts.acceptance_server import parse_args

    args = parse_args([])
    assert args.scenario == "empty"
    assert args.port == 8011


def test_cli_accepts_an_explicit_valid_port():
    from scripts.acceptance_server import parse_args

    args = parse_args(["--scenario", "accepted", "--port", "8011"])
    assert args.scenario == "accepted"
    assert args.port == 8011


@pytest.mark.asyncio
async def test_environment_serves_accepted_scenario_and_cleans_owned_resources():
    from scripts.acceptance_server import acceptance_environment

    before = schema_names()
    storage_root: Path | None = None
    schema = ""
    async with acceptance_environment("accepted") as runtime:
        storage_root = runtime.storage_root
        schema = runtime.schema
        assert schema not in before
        assert storage_root.is_dir()
        assert runtime.task_id
        async with runtime.session_factory() as session:
            database, current_schema = (
                await session.execute(text("SELECT current_database(), current_schema()"))
            ).one()
        assert database == "paper_review_test"
        assert current_schema == schema
        async with AsyncClient(
            transport=ASGITransport(app=runtime.app), base_url="http://acceptance"
        ) as client:
            login = await client.post(
                "/api/v1/auth/login",
                json={"username": "expert.zhou", "password": runtime.seed_password},
            )
            assert login.status_code == 200
            token = login.json()["data"]["access_token"]
            tasks = await client.get(
                "/api/v1/expert/tasks", headers={"Authorization": f"Bearer {token}"}
            )
            assert tasks.status_code == 200
            assert runtime.task_id in {item["id"] for item in tasks.json()["data"]}
    assert storage_root is not None and not storage_root.exists()
    assert schema not in schema_names()
    assert schema_names() == before


@pytest.mark.asyncio
async def test_initialization_failure_cleans_schema_and_storage(monkeypatch):
    from scripts import acceptance_server

    before = schema_names()
    observed_storage: Path | None = None

    async def fail_scenario(*_args, **_kwargs):
        nonlocal observed_storage
        observed_storage = acceptance_server.get_settings().storage_root
        raise RuntimeError("scenario failed")

    monkeypatch.setattr(acceptance_server, "_prepare_scenario", fail_scenario)
    with pytest.raises(RuntimeError, match="scenario failed"):
        async with acceptance_server.acceptance_environment("empty"):
            pass
    assert observed_storage is not None and not observed_storage.exists()
    assert schema_names() == before


@pytest.mark.asyncio
async def test_keyboard_interrupt_cleans_only_current_environment():
    from scripts.acceptance_server import acceptance_environment

    before = schema_names()
    storage_root: Path | None = None
    schema = ""
    with pytest.raises(KeyboardInterrupt):
        async with acceptance_environment("empty") as runtime:
            storage_root = runtime.storage_root
            schema = runtime.schema
            raise KeyboardInterrupt
    assert storage_root is not None and not storage_root.exists()
    assert schema not in schema_names()
    assert schema_names() == before


@pytest.mark.parametrize("scenario", ["empty", "operations"])
def test_cli_sigint_cleans_before_reporting_interruption(scenario: str):
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]

    backend_dir = Path(__file__).resolve().parents[1]
    process = subprocess.Popen(
        [
            sys.executable,
            str(backend_dir / "scripts" / "acceptance_server.py"),
            "--scenario",
            scenario,
            "--port",
            str(port),
        ],
        cwd=backend_dir.parent,
        env=os.environ.copy(),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        bufsize=1,
    )
    assert process.stdout is not None
    selector = selectors.DefaultSelector()
    selector.register(process.stdout, selectors.EVENT_READ)
    output: list[str] = []
    resource_id = ""
    storage_root: Path | None = None
    try:
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline and process.poll() is None:
            for key, _mask in selector.select(timeout=0.2):
                line = key.fileobj.readline()
                if not line:
                    continue
                output.append(line)
                if line.startswith("resource_id="):
                    resource_id = line.strip().split("=", 1)[1]
                elif line.startswith("storage_root="):
                    storage_root = Path(line.strip().split("=", 1)[1])
                if "Uvicorn running on" in line:
                    process.send_signal(signal.SIGINT)
                    remainder, _ = process.communicate(timeout=20)
                    output.append(remainder)
                    break
            else:
                continue
            break
    finally:
        selector.close()
        if process.poll() is None:
            process.send_signal(signal.SIGINT)
            try:
                remainder, _ = process.communicate(timeout=10)
                output.append(remainder)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)

    combined = "".join(output)
    assert process.returncode == 130, combined
    if scenario == "operations":
        for name in ("tenant_id", "batch_id", "school_member_id", "student_member_id", "supervisor_member_id", "eligibility_id"):
            assert f"{name}=" in combined
        assert "access_token" not in combined
        assert "password=" not in combined
    assert resource_id.startswith("test_")
    assert storage_root is not None
    assert "CancelledError" not in combined
    assert resource_id not in schema_names()
    assert not storage_root.exists()


@pytest.mark.asyncio
async def test_pilot_rehearsal_real_roles_and_two_batches():
    from collections import Counter
    from scripts.acceptance_server import acceptance_environment
    from tests.helpers import auth, login

    async with acceptance_environment("pilot") as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url="http://test") as client:
            school = await login(client, "trial.school", runtime.seed_password)
            response = await client.get("/api/v1/school-review/preparation-queue", headers=auth(school))
            assert response.status_code == 200
            rows = response.json()["data"]
            assert len(rows) == len({r["student"]["student_no"] for r in rows}) == 20
            assert sorted(Counter(r["review_batch"]["id"] for r in rows).values()) == [10, 10]
            assert Counter(r["stage"] for r in rows) == {
                "DRAFT": 3, "PREPARING": 5, "READY_FOR_DISPATCH": 4, "UNDER_REVIEW": 4,
                "RESULT_PROCESSING": 2, "COMPLETED": 2,
            }
            assert sum(r["dispatch_confirmed"] for r in rows) == 2
            student = await login(client, "trial.notyet", runtime.seed_password)
            state = await client.get("/api/v1/me/eligibility", headers=auth(student))
            assert state.json()["data"]["status"] == "UNASSIGNED"
            returned = await login(client, "trial.s09", runtime.seed_password)
            paper = (await client.get("/api/v1/theses", headers=auth(returned))).json()["data"][0]
            assert paper["return_reason"] == "请补充匿名稿的实验章节"
            assert any(e["action"] == "reject_anonymization" and e["reason"] == paper["return_reason"]
                       for e in paper["recent_events"])
            for key, open_item in (("spring_batch_id", "objections"), ("autumn_batch_id", "corrections")):
                batch = runtime.operations_ids[key]
                work = await client.get(f"/api/v1/school-admin/batches/{batch}/closeout", headers=auth(school))
                data = work.json()["data"]
                assert len(data[open_item]) == 1 and len(data["unpublished"]) == 9
                assert [r["student_no"] for r in data["not_started"]] == (
                    ["TEST202621"] if key == "autumn_batch_id" else []
                )
            expert = await login(client, "trial.expert1", runtime.seed_password)
            tasks = (await client.get("/api/v1/expert/tasks", headers=auth(expert))).json()["data"]
            assert [t["status"] for t in tasks] == ["INVITED"]
            async with runtime.session_factory() as session:
                assert await session.scalar(text("SHOW jit")) == "off"
            await _finish_pilot(client, runtime.seed_password, rows)


@pytest.mark.asyncio
async def test_tender_rehearsal_uses_bound_versions_and_distinguishes_old_papers():
    from scripts.acceptance_server import acceptance_environment
    from tests.helpers import login, auth

    async with acceptance_environment('tender') as runtime:
        async with AsyncClient(transport=ASGITransport(app=runtime.app), base_url='http://test') as client:
            school = await login(client, 'school.wang', runtime.seed_password)
            platform = await login(client, 'platform.chen', runtime.seed_password)

            async def get(actor, path, **params):
                response = await client.get('/api/v1/' + path, headers=auth(actor), params=params)
                assert response.status_code == 200, response.text
                return response.json()['data']

            ids = runtime.operations_ids
            all_rows = await get(school, 'school-review/progress')
            recent = await get(school, 'school-review/progress', time_scope='past_year')
            assert len(all_rows['items']) == 10 and len(recent['items']) == 9
            assert ids['older_id'] not in {row['thesis_id'] for row in recent['items']}
            flagged = await get(school, 'school-review/theses/' + ids['warning_id'])
            assert {'TITLE_NOT_FOUND', 'SCHOOL_TERM'} <= {f['kind'] for f in flagged['anonymization']['findings']}
            rows = await get(platform, 'platform-review/dispatch-candidates', thesis_id=ids['matching_id'])
            assert rows[0]['username'] == 'trial.expert2' and rows[0]['hard_allowed']
            assert any(hit.get('source') == 'anonymous_pdf' for hit in rows[0]['match_reasons'])
            assert 'pdf_keyword_hashes' not in str(rows)
            geography = await get(platform, 'platform-review/geography')
            assert geography['receiving']['unmatched'] == 1
            assert all(geography[side]['regions'][0]['units'][0]['point'] for side in ('sending', 'receiving'))
            assert (runtime.storage_root / 'samples' / '论文.zip').is_file()


async def _finish_pilot(client, password, papers):
    """Drive the remaining handoffs using only the same public endpoints as the UI."""
    from collections import Counter
    from uuid import uuid4

    from scripts.pilot_scenario import submit_pilot_review
    from tests.helpers import assignment_payload, attach_files, auth, login, submit_current_draft
    from tests.pdf_samples import pdf_bytes
    from tests.test_review import VALID_DRAFT

    async def request(actor, path, body=None, expected=200):
        response = await client.request(
            "GET" if body is None else "POST", "/api/v1/" + path,
            headers=auth(actor, str(uuid4())), json=body,
        )
        assert response.status_code == expected, (path, response.status_code, response.text[:300])
        return response.json()["data"]

    school = await login(client, "school.wang", password)
    colleague = await login(client, "trial.school", password)
    platform = await login(client, "platform.chen", password)
    batches = {}
    for batch in await request(school, "school-admin/batches"):
        path = "school-admin/batches/" + batch["id"]
        closed = await request(school, path + ":close-submissions", {"expected_version": batch["version"]})
        batches[path] = {"expected_version": closed["version"]}
        await request(colleague, path + ":archive", batches[path], expected=409)
    assert len(batches) == 2

    # Closing intake must not strand either an existing draft or a returned version.
    students = {}
    for row in papers:
        number = row["student"]["student_no"]
        username = "student.lin" if number == "20260042" else "trial.s" + number[-2:]
        tid = row["id"]
        students[tid] = await login(client, username, password)
        if row["stage"] != "DRAFT":
            continue
        student = students[tid]
        draft = await request(student, f"theses/{tid}")
        title = draft["current_version"]["title"]
        await attach_files(client, student, tid, original_bytes=pdf_bytes(title + " 补充实验原文"),
                           anonymous_bytes=pdf_bytes(title + " 补充实验分析"))
        submitted = await submit_current_draft(client, f"/api/v1/theses/{tid}:submit",
            headers=auth(student, str(uuid4())), json={"version": draft["version"]})
        assert submitted.status_code == 200, submitted.text
        assert submitted.json()["data"]["stage"] == "PREPARING"

    experts = [f"trial.expert{i}" for i in range(1, 9)]
    queue = "school-review/preparation-queue"
    to_send = [r for r in await request(school, queue) if r["stage"] in ("PREPARING", "READY_FOR_DISPATCH")]
    assert len(to_send) == 12
    for index, row in enumerate(to_send):
        tid = row["id"]
        path = f"school-review/theses/{tid}"
        detail = await request(school, path)
        if detail["stage"] == "PREPARING":
            detail = await request(school, path + ":confirm-anonymization", {
                "version": detail["version"], "decision": "PASS", "reason": "校内核验记录",
                "expected_report_id": detail["anonymization"]["report_id"],
            })
        if "CONFIRM_DISPATCH" in detail["allowed_actions"]:
            await request(colleague, path + ":confirm-dispatch", {"version": detail["version"]})
        candidate = await assignment_payload(client, platform, tid, experts[index % len(experts)])
        await request(platform, f"platform-review/theses/{tid}:assign", candidate)

    variants = [
        {"innovation": 15, "recommendation": "修改后通过"},
        {"innovation": 8, "methodology": 6, "recommendation": "不通过"},
    ]
    completed = 0
    for name in ["expert.zhou", "expert.qian", *experts]:
        expert = await login(client, name, password)
        for task in await request(expert, "expert/tasks"):
            if task["status"] not in ("INVITED", "IN_REVIEW"):
                continue
            path = "expert/tasks/" + task["id"]
            if task["status"] == "INVITED":
                await request(expert, path + ":accept", {})
            scores = variants[completed] if completed < len(variants) else {}
            await submit_pilot_review(request, expert, task["id"], {**VALID_DRAFT, **scores})
            completed += 1
    assert completed == 16
    for row in await request(school, queue):
        if row["stage"] == "RESULT_PROCESSING":
            path = "school-review/theses/" + row["id"]
            result = await request(school, path + "/results")
            await request(school, path + ":publish", {"version": result["version"]})

    correction_path = "school-review/corrections"
    [item] = await request(colleague, correction_path)
    await request(colleague, f"{correction_path}/{item['id']}:activate", {
        "version": item["version"], "reason": "评分分项核对完成",
    })
    [objection] = await request(school, "school-review/objections")
    path = "school-review/objections/" + objection["id"]
    await request(school, path + ":start", {})
    await request(colleague, path + ":record-resolution", {"channel": "ONLINE", "conclusion": "复核后维持原评分"})
    for path, body in batches.items():
        work = await request(school, path + "/closeout")
        assert not any(work[key] for key in ("unpublished", "corrections", "objections"))
        assert (await request(colleague, path + ":archive", body))["status"] == "ARCHIVED"

    supervisor = await login(client, "supervisor.zhao", password)
    results = await request(supervisor, "supervisor/theses/published")
    assert len(results) == 20 and {r["id"] for r in results} == set(students)
    outcomes = Counter()
    for tid, student in students.items():
        result = await request(student, f"my/theses/{tid}/published-result")
        assert result["thesis_id"] == tid and len(result["items"]) == 1
        outcomes[result["outcome"]["label"]] += 1
    assert outcomes == {"通过": 18, "修改后通过": 1, "不通过": 1}
