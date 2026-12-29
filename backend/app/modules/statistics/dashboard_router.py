from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.core.response import ok
from app.db.session import get_session
from app.modules.auth.deps import CurrentUser, require_roles
from app.modules.statistics.dashboard_service import dashboard
from app.modules.statistics.expert_stat_service import expert_statistics
from app.modules.statistics.geography import geography
from app.modules.statistics.service import review_statistics
from app.shared.enums import RoleCode
from app.shared.time_scope import TimeScopeRequest, time_scope_request

router = APIRouter(prefix='/api/v1', tags=['dashboard'])


@router.get('/school-review/dashboard')
async def school_dashboard(request: Request,
                           current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
                           session: AsyncSession = Depends(get_session),
                           scope: TimeScopeRequest = Depends(time_scope_request)):
    return ok(await dashboard(session, current, scope, scores=True), request_id=getattr(request.state, 'request_id', None))


@router.get('/school-review/statistics')
async def school_review_statistics(request: Request, response: Response,
                                   start_date: str | None = None, end_date: str | None = None,
                                   current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
                                   session: AsyncSession = Depends(get_session)):
    data = await review_statistics(session, current, start_date, end_date)
    response.headers['Cache-Control'] = 'no-store'
    return ok(data, request_id=getattr(request.state, 'request_id', None))


@router.get('/platform-review/dashboard')
async def platform_dashboard(request: Request,
                             current: CurrentUser = Depends(require_roles(RoleCode.PLATFORM_REVIEWER)),
                             session: AsyncSession = Depends(get_session),
                             scope: TimeScopeRequest = Depends(time_scope_request)):
    return ok(await dashboard(session, current, scope), request_id=getattr(request.state, 'request_id', None))


@router.get('/platform-review/expert-statistics')
async def platform_expert_statistics(request: Request, response: Response,
                                     start_date: str | None = None, end_date: str | None = None,
                                     current: CurrentUser = Depends(require_roles(RoleCode.PLATFORM_REVIEWER)),
                                     session: AsyncSession = Depends(get_session)):
    if set(request.query_params) - {'start_date', 'end_date'}:
        raise AppError('VALIDATION_FAILED', 422, '接评分析仅支持按送出日期筛选')
    data = await expert_statistics(session, current, start_date, end_date)
    response.headers['Cache-Control'] = 'no-store'
    return ok(data, request_id=getattr(request.state, 'request_id', None))


@router.get('/platform-review/geography')
async def platform_geography(request: Request, response: Response,
                             start_date: str | None = None, end_date: str | None = None,
                             current: CurrentUser = Depends(require_roles(RoleCode.PLATFORM_REVIEWER)),
                             session: AsyncSession = Depends(get_session)):
    if set(request.query_params) - {'start_date', 'end_date'}:
        raise AppError('VALIDATION_FAILED', 422, '地域分布仅支持按送出日期筛选')
    data = await geography(session, current, start_date, end_date)
    response.headers['Cache-Control'] = 'no-store'
    return ok(data, request_id=getattr(request.state, 'request_id', None))
