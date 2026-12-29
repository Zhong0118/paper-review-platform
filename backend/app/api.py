from functools import cache
from pathlib import Path

from alembic.script import ScriptDirectory
from fastapi import APIRouter, Depends, Request
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.response import error_response, ok
from app.db.session import get_session
from app.modules.auth.router import me_router, router as auth_router
from app.modules.files.router import router as files_router
from app.modules.dispatch.router import expert_router, platform_router, task_router
from app.modules.thesis.router import school_router, student_router
from app.modules.tenant.router import school_admin_router, system_router
from app.modules.user.router import school_member_router

from app.modules.expert.router import profile_router, router as expert_management_router

from app.modules.tenant.program_router import router as program_router
from app.modules.tenant.catalog_router import router as catalog_router

from app.modules.review.correction_router import router as correction_router
from app.modules.statistics.dashboard_router import router as dashboard_router

from app.modules.thesis.check_history import router as check_history_router
from app.modules.thesis.format_runs import router as format_runs_router
from app.modules.thesis.sensitive_terms import router as sensitive_router

from app.modules.files.transform_router import router as transform_router

router = APIRouter()
router.include_router(transform_router)
router.include_router(check_history_router)
router.include_router(format_runs_router)
router.include_router(sensitive_router)
router.include_router(dashboard_router)
router.include_router(correction_router)
router.include_router(catalog_router)
router.include_router(program_router)
router.include_router(expert_management_router)
router.include_router(profile_router)
router.include_router(auth_router)
router.include_router(me_router)
router.include_router(files_router)
router.include_router(student_router)
router.include_router(school_router)
router.include_router(platform_router)
router.include_router(expert_router)
router.include_router(task_router)
router.include_router(system_router)
router.include_router(school_admin_router)
router.include_router(school_member_router)


@router.get("/healthz")
async def healthz(request: Request):
    return ok({"status": "ok"}, request_id=getattr(request.state, "request_id", None))


@cache
def _migration_head() -> str | None:
    return ScriptDirectory(str(Path(__file__).resolve().parents[1] / "alembic")).get_current_head()


@router.get("/readyz")
async def readyz(request: Request, session: AsyncSession = Depends(get_session)):
    request_id = getattr(request.state, "request_id", None)
    try:
        version = None
        if await session.scalar(text("SELECT to_regclass('alembic_version') IS NOT NULL")):
            version = (await session.execute(text("SELECT version_num FROM alembic_version"))).scalar_one_or_none()
        if version and version == _migration_head():
            return ok({"status": "ready", "alembic": version}, request_id=request_id)
        status = "migration_mismatch" if version else "not_migrated"
    except Exception:
        # This endpoint is public. Do not disclose connection strings or SQL errors.
        status = "unavailable"
    return error_response(
        code="SERVICE_UNAVAILABLE", message="服务尚未就绪", http_status=503,
        request_id=request_id, details={"status": status},
    )
