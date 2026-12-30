"""Identity definitions required by account provisioning, independent of demo data."""
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.user.models import Role

ROLE_DEFS = [
    ("system_admin", "系统管理员", True),
    ("school_reviewer", "学校审核人员", False),
    ("platform_reviewer", "百杰审核人员", True),
    ("student", "学生", False),
    ("supervisor", "导师", False),
    ("expert", "专家", True),
]


async def ensure_roles(session: AsyncSession) -> None:
    existing = {row.code: row.is_platform for row in await session.scalars(select(Role))}
    for code, name, is_platform in ROLE_DEFS:
        if code not in existing:
            session.add(Role(code=code, name=name, is_platform=is_platform))
        elif existing[code] != is_platform:
            raise ValueError("inconsistent role scope")
    await session.flush()
