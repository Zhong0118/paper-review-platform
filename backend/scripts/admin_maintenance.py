"""Offline global account maintenance. Never imported by the API."""
import argparse
import asyncio
import os
import re
import sys
import warnings
from getpass import GetPassWarning, getpass
from pathlib import Path
from uuid import uuid4

from alembic.script import ScriptDirectory
from sqlalchemy import select, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from app.core.exceptions import AppError
from app.core.security import hash_password
from app.modules.audit.models import AuditEvent
from app.modules.auth.service import load_active_identity, revoke_user_sessions
from app.modules.expert.models import Expert
from app.modules.user.models import Role, TenantUserMembership, User, UserRoleAssignment
from app.modules.user.role_service import ensure_roles
from app.modules.user.schema import ResetPasswordInput
from app.shared.enums import RoleCode

ADMINS = (RoleCode.SYSTEM_ADMIN, RoleCode.PLATFORM_REVIEWER)


class Refused(Exception):
    """Only fixed, non-sensitive messages may be sent to the operator."""


class Parser(argparse.ArgumentParser):
    def error(self, message):
        # argparse otherwise echoes unknown arguments, including attempted passwords.
        raise Refused("参数无效。请用 --help 核对参数，不要在命令行传入口令。")


def arguments(argv):
    parser = Parser(description="停服后维护全局账号，密码通过终端隐藏输入", allow_abbrev=False)
    parser.add_argument("command", choices=("bootstrap", "reset-global-password"))
    parser.add_argument("--database", required=True, help="核对目标数据库名")
    parser.add_argument("--schema", default="public")
    parser.add_argument("--confirm-offline", action="store_true", help="确认已核验身份并停止应用和后台任务")
    parser.add_argument("--username", required=True)
    parser.add_argument("--role", required=True, choices=(*ADMINS, RoleCode.EXPERT))
    parser.add_argument("--display-name", help="仅首次建立管理员时必填")
    args = parser.parse_args(argv)
    if not args.confirm_offline:
        raise Refused("请先核验身份并停止服务，确认维护窗口后再指定 --confirm-offline。")
    if not re.fullmatch(r"[a-z0-9._-]{3,64}", args.username):
        raise Refused("请核对登录账号，应为 3 至 64 位小写字母、数字、点、下划线或短横线。")
    if not re.fullmatch(r"[a-zA-Z_][a-zA-Z_0-9]{0,62}", args.schema):
        raise Refused("请核对目标 schema。")
    if args.command == "bootstrap":
        args.display_name = (args.display_name or "").strip()
        if args.role not in ADMINS or not 1 <= len(args.display_name) <= 128:
            raise Refused("仅可建立系统管理员或平台运营账号，请提供显示姓名。")
    elif args.display_name is not None:
        raise Refused("重置密码不能修改姓名。")
    return args


def read_password():
    with warnings.catch_warnings():
        warnings.simplefilter("error", GetPassWarning)
        password = getpass("新密码（12 至 128 位）：")
        if not password.strip() or password != getpass("再次输入新密码："):
            raise Refused("密码为空或两次输入不一致。")
    try:
        return ResetPasswordInput(password=password).password
    except ValueError:
        raise Refused("密码须为 12 至 128 位。") from None


async def check_window(session, args):
    db, schema, allowed = (await session.execute(text("""
        SELECT current_database(), current_schema(), rolsuper OR rolbypassrls
        FROM pg_catalog.pg_roles WHERE rolname = session_user AND current_user = session_user
    """))).one()
    if not allowed:
        raise Refused("数据库登录缺少独立维护权限。")
    if db != args.database or schema != args.schema:
        raise Refused("目标数据库或 schema 不一致。")
    if await session.scalar(text("""
        SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_stat_activity
         WHERE datname=current_database() AND pid<>pg_backend_pid()
           AND (backend_type='client backend' OR backend_type IS NULL))
    """)):
        raise Refused("数据库仍有其他连接，请停服并关闭连接池后再维护。")
    head = ScriptDirectory(str(BACKEND / "alembic")).get_current_head()
    revisions = (await session.scalars(text("SELECT version_num FROM alembic_version"))).all()
    if not head or revisions != [head]:
        raise Refused("数据库版本与当前代码不匹配。")
    await session.execute(text("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE NOWAIT"))


async def bootstrap(session, args, password_hash):
    if await session.scalar(select(User.id).where(User.username == args.username)):
        raise Refused("登录名已存在，禁止复用或升级已有账号。")
    await ensure_roles(session)
    role = (await session.scalars(select(Role).where(Role.code == args.role))).one()
    if await session.scalar(select(UserRoleAssignment.id).where(UserRoleAssignment.role_id == role.id)):
        raise Refused("该角色已有管理员。如需恢复，请核验原账号后重置密码。")
    user = User(username=args.username, display_name=args.display_name, password_hash=password_hash)
    session.add(user)
    await session.flush()
    session.add(UserRoleAssignment(user_id=user.id, role_id=role.id, tenant_id=None))
    return user.id, 0


async def reset_password(session, args, password_hash):
    user = await session.scalar(select(User).where(
        User.username == args.username, User.provisioned_tenant_id.is_(None),
        ~select(TenantUserMembership.id).where(TenantUserMembership.user_id == User.id).exists(),
    ).with_for_update())
    denied = "账号不符合指定的有效全局身份，无法重置。"
    if not user:
        raise Refused(denied)
    try:
        identity = await load_active_identity(session, user.id)
    except AppError:
        raise Refused(denied) from None
    # Authentication deliberately loads only the role ID and code.
    await session.refresh(identity.role, ["is_platform"])
    if identity.role.code != args.role or not identity.role.is_platform or identity.assignment.tenant_id is not None:
        raise Refused(denied)
    expert_id = await session.scalar(select(Expert.id).where(Expert.user_id == user.id))
    if (expert_id is not None) != (args.role == RoleCode.EXPERT):
        raise Refused(denied)
    revoked = await revoke_user_sessions(session, user.id)
    user.password_hash = password_hash
    return user.id, revoked


async def maintain(args):
    value = os.environ.get("MAINTENANCE_DATABASE_URL")
    if not value:
        raise Refused("缺少独立的 MAINTENANCE_DATABASE_URL。")
    url = make_url(value)
    if url.drivername != "postgresql+asyncpg" or not url.username or url.database != args.database:
        raise Refused("请核对维护连接、驱动与目标数据库名。")
    password_hash = hash_password(read_password())
    engine = create_async_engine(url, hide_parameters=True, connect_args={"server_settings": {
        "search_path": f'"{args.schema}", pg_temp', "lock_timeout": "3s",
    }})
    request_id = str(uuid4())
    try:
        async with AsyncSession(engine) as session, session.begin():
            await check_window(session, args)
            create = args.command == "bootstrap"
            target, revoked = await (bootstrap if create else reset_password)(session, args, password_hash)
            session.add(AuditEvent(
                actor_id=None, tenant_id=None, object_type="user", object_id=str(target),
                action="bootstrap_global_admin" if create else "reset_global_password",
                request_id=request_id, detail={"role": args.role, "revoked_sessions": revoked},
            ))
    finally:
        await engine.dispose()
    print(f"操作已完成。审计追踪号 {request_id}")


async def main(argv=None):
    try:
        await maintain(arguments(argv))
        return 0
    except Refused as error:
        print(error, file=sys.stderr)
    except (GetPassWarning, EOFError, KeyboardInterrupt):
        print("未能完成终端隐藏输入，操作取消。", file=sys.stderr)
    except Exception:
        # Driver and validation exceptions can contain credentials or bound parameters.
        print("维护未确认成功，请核对连接、权限、迁移及审计记录后再处理。", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
