"""Offline global account lifecycle in a fresh, isolated, role-separated schema."""
from contextlib import asynccontextmanager
from uuid import UUID

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.core.exceptions import AppError
from app.modules.audit.models import AuditEvent
from app.modules.auth import service as auth
from app.modules.expert.models import Expert
from app.modules.user.models import Role, User, UserRoleAssignment
from scripts import admin_maintenance as cli
from tests.conftest import TEST_DB_NAME, _test_url


@asynccontextmanager
async def connection(roles, url=None):
    engine = create_async_engine(url or _test_url(), connect_args={"server_settings": {"search_path": roles.schema}})
    try:
        async with AsyncSession(engine) as session:
            yield session
    finally:
        await engine.dispose()


@pytest.fixture
def maintain(rls_role_environment, monkeypatch):
    monkeypatch.setenv("MAINTENANCE_DATABASE_URL", _test_url())

    async def run(username, role, password, *, bootstrap=False):
        monkeypatch.setattr(cli, "getpass", lambda prompt: password)
        command = "bootstrap" if bootstrap else "reset-global-password"
        return await cli.main([command, "--database", TEST_DB_NAME, "--schema", rls_role_environment.schema,
                               "--confirm-offline", "--role", role, "--username", username,
                               *(["--display-name", "测试人员"] if bootstrap else [])])
    return run


async def test_no_implicit_connection_or_command_line_password(monkeypatch, capsys):
    monkeypatch.delenv("MAINTENANCE_DATABASE_URL", raising=False)
    args = ["reset-global-password", "--role", "expert", "--username", "review.global", "--database", TEST_DB_NAME]
    assert await cli.main(args) != 0
    assert "--confirm-offline" in capsys.readouterr().err
    args.append("--confirm-offline")
    assert await cli.main(args) != 0
    assert "MAINTENANCE_DATABASE_URL" in capsys.readouterr().err
    assert await cli.main(args + ["--password", "DoNotEcho-123"]) != 0
    assert "DoNotEcho-123" not in capsys.readouterr().err


async def test_empty_install_and_password_recovery(rls_role_environment, maintain, capsys):
    roles = rls_role_environment
    name, role = "ops.first", "system_admin"
    initial, changed = "Synthetic-first-1", "Synthetic-second-2"
    assert await maintain(name, role, initial, bootstrap=True) == 0
    assert await maintain("another.admin", role, changed, bootstrap=True) != 0
    assert await maintain(name, "platform_reviewer", changed, bootstrap=True) != 0
    assert await maintain(name, "platform_reviewer", changed) != 0
    assert await maintain("ops.second", "platform_reviewer", initial, bootstrap=True) == 0
    async with connection(roles, roles.auth_url) as session:
        login = await auth.login(session, name, initial)
        assert login["user"]["tenant_id"] is None and login["user"]["role"] == role
        target = UUID(login["user"]["id"])
        await session.commit()
    assert await maintain(name, role, changed) == 0
    async with connection(roles, roles.auth_url) as session:
        with pytest.raises(AppError):
            await auth.login(session, name, initial)
        with pytest.raises(AppError):
            await auth.load_active_identity(session, target, token_role=role, token_auth_version=1)
        with pytest.raises(AppError):
            await auth.refresh_tokens(session, login["refresh_token"])
        assert (await auth.login(session, name, changed))["user"]["id"] == str(target)
    async with connection(roles) as session:
        assert await session.scalar(text("SELECT count(*) FROM roles")) == 6
        assert await session.scalar(text("SELECT count(*) FROM users")) == 2
        assert await session.scalar(text("SELECT count(*) FROM tenants")) == 0
        assert await session.scalar(select(User.auth_version).where(User.id == target)) == 2
        events = list(await session.scalars(select(AuditEvent)))
        assert len(events) == 3 and all(e.actor_id is None and e.tenant_id is None for e in events)
        event = next(e for e in events if e.action == "reset_global_password")
        assert event.object_id == str(target) and event.detail["revoked_sessions"] == 1
    captured = capsys.readouterr()
    output = captured.out + captured.err + str([e.detail for e in events])
    assert not any(value in output for value in (name, initial, changed, login["refresh_token"], "$argon2"))


async def test_requires_offline_maintenance_and_rolls_back_without_audit(
    rls_role_environment, maintain, monkeypatch, capsys,
):
    roles = rls_role_environment
    name, role, password = "local.ops", "platform_reviewer", "Synthetic-first-1"
    async with connection(roles, roles.business_url) as session:
        await session.execute(text("SELECT 1"))
        assert await maintain(name, role, password, bootstrap=True) != 0
        assert "连接" in capsys.readouterr().err
    monkeypatch.setenv("MAINTENANCE_DATABASE_URL", roles.migration_url)
    assert await maintain(name, role, password, bootstrap=True) != 0
    assert "维护权限" in capsys.readouterr().err
    monkeypatch.setenv("MAINTENANCE_DATABASE_URL", _test_url())
    async with connection(roles) as session:
        await session.execute(text("ALTER TABLE audit_events ADD CONSTRAINT refuse_test_audit CHECK (false)"))
        await session.commit()
    assert await maintain(name, role, password, bootstrap=True) != 0
    assert password not in capsys.readouterr().err
    async with connection(roles) as session:
        assert await session.scalar(text("SELECT count(*) FROM users")) == 0
        assert await session.scalar(text("SELECT count(*) FROM roles")) == 0


async def test_reset_requires_the_exact_global_identity(rls_role_environment, maintain):
    roles = rls_role_environment
    password = "Synthetic-first-1"
    assert await maintain("admin.first", "system_admin", password, bootstrap=True) == 0
    async with connection(roles) as session:
        for username, code in (("review.author", "student"), ("review.global", "expert")):
            user = User(username=username, status="ACTIVE")
            session.add(user)
            await session.flush()
            role_id = await session.scalar(select(Role.id).where(Role.code == code))
            session.add(UserRoleAssignment(user_id=user.id, role_id=role_id))
        await session.commit()
    assert await maintain("review.author", "system_admin", password) != 0
    assert await maintain("review.global", "expert", password) != 0
    async with connection(roles) as session:
        expert = await session.scalar(select(User).where(User.username == "review.global"))
        session.add(Expert(user_id=expert.id, service_status="UNAVAILABLE", discipline_codes=[]))
        await session.commit()
    assert await maintain("review.global", "expert", password) == 0
    async with connection(roles) as session:
        assert await session.scalar(select(Expert.service_status)) == "UNAVAILABLE"
        assert await session.scalar(select(User.auth_version).where(User.username == "review.author")) == 1
