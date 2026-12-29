import pytest
from sqlalchemy import text
from httpx import ASGITransport, AsyncClient

from app.main import create_app


@pytest.mark.asyncio
async def test_healthz_ok():
    app = create_app()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/healthz")
    assert res.status_code == 200
    body = res.json()
    assert body["code"] == "OK"
    assert "request_id" in body


@pytest.mark.asyncio
async def test_readyz_requires_the_current_migration(client, db_session):
    # Change only a transaction-local copy, leaving the migrated schema untouched.
    await db_session.execute(text("CREATE TEMP TABLE alembic_version ON COMMIT DROP AS TABLE alembic_version"))
    ready = await client.get("/readyz")
    assert ready.status_code == 200
    assert ready.json()["data"]["status"] == "ready"
    assert ready.json()["data"]["alembic"] == await db_session.scalar(text("SELECT version_num FROM alembic_version"))

    await db_session.execute(text("DELETE FROM pg_temp.alembic_version"))
    missing = await client.get("/readyz")
    assert missing.status_code == 503
    assert missing.json()["data"]["status"] == "not_migrated"

    await db_session.execute(text("INSERT INTO pg_temp.alembic_version VALUES ('obsolete_revision')"))
    stale = await client.get("/readyz")
    assert stale.status_code == 503
    assert stale.json()["data"]["status"] == "migration_mismatch"
    assert "obsolete_revision" not in stale.text


@pytest.mark.asyncio
async def test_readiness_failure_is_not_liveness_failure(client, db_session, monkeypatch):
    async def offline(*args):
        raise OSError("private connection details")

    monkeypatch.setattr(db_session, "scalar", offline)
    response = await client.get("/readyz")
    assert response.status_code == 503
    assert "private connection details" not in response.text
    assert (await client.get("/healthz")).status_code == 200
