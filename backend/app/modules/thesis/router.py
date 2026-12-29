from app.shared.time_scope import TimeScopeRequest, time_scope_request
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.response import ok
from app.db.session import get_session
from app.modules.auth.deps import CurrentUser, get_current_user, require_roles
from app.modules.result.objection_service import CreateObjection, ResolveObjection
from app.modules.thesis import service as thesis_service
from app.modules.thesis.service import ConfirmInput, DraftEditInput, DraftInput, SubmitInput, WithdrawInput
from app.shared.enums import RoleCode

student_router = APIRouter(prefix="/api/v1", tags=["theses"])
school_router = APIRouter(prefix="/api/v1/school-review", tags=["school-review"])


@student_router.post("/theses")
async def create_thesis(
    body: DraftInput,
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.STUDENT)),
    session: AsyncSession = Depends(get_session),
):
    thesis = await thesis_service.create_draft(session, current, body)
    data = await thesis_service.serialize_thesis(session, current, thesis)
    await session.commit()
    return ok(data, request_id=getattr(request.state, "request_id", None))


@student_router.get("/theses")
async def list_theses(
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.STUDENT)),
    session: AsyncSession = Depends(get_session),
    scope: TimeScopeRequest = Depends(time_scope_request),
):
    items = await thesis_service.list_student_theses(session, current, time_scope=scope.scope, as_of=scope.as_of)
    data = await thesis_service.serialize_theses(session, current, items)
    return ok(data, request_id=getattr(request.state, "request_id", None))


@student_router.get("/theses/{thesis_id}")
async def get_thesis(
    thesis_id: UUID,
    request: Request,
    current: CurrentUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    if current.role == RoleCode.SCHOOL_REVIEWER:
        thesis = await thesis_service.get_school_thesis(session, current, thesis_id)
    elif current.role == RoleCode.STUDENT:
        thesis = await thesis_service.get_student_thesis(session, current, thesis_id)
    else:
        from app.core.exceptions import AppError

        raise AppError("RESOURCE_NOT_FOUND", 404, "资源不存在或不可见")
    data = await thesis_service.serialize_thesis(session, current, thesis)
    return ok(data, request_id=getattr(request.state, "request_id", None))


@student_router.patch("/theses/{thesis_id}")
async def patch_thesis(
    thesis_id: UUID,
    body: DraftEditInput,
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.STUDENT)),
    session: AsyncSession = Depends(get_session),
):
    thesis = await thesis_service.patch_draft(session, current, thesis_id, body)
    data = await thesis_service.serialize_thesis(session, current, thesis)
    await session.commit()
    return ok(data, request_id=getattr(request.state, "request_id", None))


@student_router.delete("/theses/{thesis_id}")
async def delete_thesis(
    thesis_id: UUID,
    request: Request,
    revision: str = Header(alias="If-Draft-Revision", pattern=r"^[0-9a-f]{64}$"),
    current: CurrentUser = Depends(require_roles(RoleCode.STUDENT)),
    session: AsyncSession = Depends(get_session),
):
    await thesis_service.delete_draft(session, current, thesis_id, revision)
    await session.commit()
    return ok({}, request_id=getattr(request.state, "request_id", None))


@student_router.post("/theses/{thesis_id}:submit")
async def submit_thesis(
    thesis_id: UUID,
    body: SubmitInput,
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.STUDENT)),
    session: AsyncSession = Depends(get_session),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
):
    command = {"id": str(thesis_id), **body.model_dump(exclude_none=True)}
    cached = await thesis_service.remember_idempotent(
        session, current, idempotency_key, "submit", command
    )
    if cached:
        return ok(cached, request_id=getattr(request.state, "request_id", None))
    thesis = await thesis_service.submit(
        session, current, thesis_id, body.version, getattr(request.state, "request_id", None), body.expected_content_revision
    )
    data = await thesis_service.serialize_thesis(session, current, thesis)
    await thesis_service.store_idempotent(
        session, current, idempotency_key, "submit", command, data
    )
    await session.commit()
    return ok(data, request_id=getattr(request.state, "request_id", None))


@student_router.post("/theses/{thesis_id}:withdraw")
async def withdraw_thesis(
    thesis_id: UUID,
    body: WithdrawInput,
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.STUDENT)),
    session: AsyncSession = Depends(get_session),
):
    thesis = await thesis_service.withdraw(session, current, thesis_id, body.version, body.reason)
    data = await thesis_service.serialize_thesis(session, current, thesis)
    await session.commit()
    return ok(data, request_id=getattr(request.state, "request_id", None))


@school_router.get("/preparation-queue")
async def preparation_queue(
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
    session: AsyncSession = Depends(get_session),
    scope: TimeScopeRequest = Depends(time_scope_request),
):
    rows = await thesis_service.preparation_queue(session, current, time_scope=scope.scope, as_of=scope.as_of)
    return ok(rows, request_id=getattr(request.state, "request_id", None))


@school_router.get("/theses")
async def school_list(
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
    session: AsyncSession = Depends(get_session),
    scope: TimeScopeRequest = Depends(time_scope_request),
):
    items = await thesis_service.list_school_theses(session, current, time_scope=scope.scope, as_of=scope.as_of)
    data = await thesis_service.serialize_theses(session, current, items)
    return ok(data, request_id=getattr(request.state, "request_id", None))


@school_router.get("/theses/{thesis_id}")
async def school_get(
    thesis_id: UUID,
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
    session: AsyncSession = Depends(get_session),
):
    thesis = await thesis_service.get_school_thesis(session, current, thesis_id)
    data = await thesis_service.serialize_thesis(session, current, thesis)
    return ok(data, request_id=getattr(request.state, "request_id", None))


@school_router.post("/theses/{thesis_id}:confirm-anonymization")
async def school_confirm(
    thesis_id: UUID,
    body: ConfirmInput,
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
    session: AsyncSession = Depends(get_session),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
):
    cached = await thesis_service.remember_idempotent(
        session, current, idempotency_key, "confirm", {"id": str(thesis_id), **body.model_dump()}
    )
    if cached:
        return ok(cached, request_id=getattr(request.state, "request_id", None))
    thesis = await thesis_service.confirm_anonymization(
        session, current, thesis_id, body, getattr(request.state, "request_id", None)
    )
    data = await thesis_service.serialize_thesis(session, current, thesis)
    await thesis_service.store_idempotent(
        session, current, idempotency_key, "confirm", {"id": str(thesis_id), **body.model_dump()}, data
    )
    await session.commit()
    return ok(data, request_id=getattr(request.state, "request_id", None))


class DispatchConfirmInput(BaseModel):
    version: int


@school_router.post("/theses/{thesis_id}:confirm-dispatch")
async def school_confirm_dispatch(
    thesis_id: UUID,
    body: DispatchConfirmInput,
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
    session: AsyncSession = Depends(get_session),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
):
    from app.modules.dispatch import service as dispatch_service

    cached = await thesis_service.remember_idempotent(
        session, current, idempotency_key, "confirm-dispatch", {"id": str(thesis_id), "version": body.version}
    )
    if cached:
        return ok(cached, request_id=getattr(request.state, "request_id", None))
    thesis = await thesis_service.get_school_thesis(session, current, thesis_id)
    round_ = await dispatch_service.confirm_dispatch(
        session, current, thesis, body.version, getattr(request.state, "request_id", None)
    )
    data = await thesis_service.serialize_thesis(session, current, thesis)
    data["round"] = dispatch_service.serialize_round(round_)
    await thesis_service.store_idempotent(
        session, current, idempotency_key, "confirm-dispatch", {"id": str(thesis_id), "version": body.version}, data
    )
    await session.commit()
    return ok(data, request_id=getattr(request.state, "request_id", None))


@school_router.get("/progress")
async def school_progress_list(
    request: Request,
    response: Response,
    status_filter: str = "ALL",
    current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
    session: AsyncSession = Depends(get_session),
    scope: TimeScopeRequest = Depends(time_scope_request),
):
    from app.modules.dispatch import service as dispatch_service

    data = await dispatch_service.school_progress_list(session, current, time_scope=scope.scope, as_of=scope.as_of, status_filter=status_filter)
    if scope.lower:
        count = await thesis_service.earlier_school_pending(session, current, scope.lower, results=False)
        response.headers["X-Earlier-Pending"] = str(count)
    return ok(data, request_id=getattr(request.state, "request_id", None))


@school_router.get("/theses/{thesis_id}/progress")
async def school_progress(
    thesis_id: UUID,
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
    session: AsyncSession = Depends(get_session),
):
    from app.modules.dispatch import service as dispatch_service

    thesis = await thesis_service.get_school_thesis(session, current, thesis_id)
    data = await dispatch_service.school_progress(session, thesis)
    return ok(data, request_id=getattr(request.state, "request_id", None))


class PublishInput(BaseModel):
    version: int


@school_router.get("/theses/{thesis_id}/published-review.pdf")
async def download_published_review(
    thesis_id: UUID,
    current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
    session: AsyncSession = Depends(get_session),
):
    from fastapi.responses import Response
    from starlette.concurrency import run_in_threadpool
    from app.modules.result.export_service import render_publication
    from app.modules.result.service import latest_publication

    thesis = await thesis_service.get_school_thesis(session, current, thesis_id)
    _, publication = await latest_publication(session, thesis)
    body = await run_in_threadpool(render_publication, publication.snapshot,
                                   publication.publication_no, publication.published_at)
    return Response(body, media_type="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="review-{str(thesis.id)[:8]}-v{publication.publication_no}.pdf"',
        "Cache-Control": "no-store",
    })


@school_router.get("/result-queue")
async def school_result_queue(
    request: Request,
    response: Response,
    thesis_id: UUID | None = None,
    current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
    session: AsyncSession = Depends(get_session),
    scope: TimeScopeRequest = Depends(time_scope_request),
):
    data = await thesis_service.school_result_queue(
        session, current, thesis_id=thesis_id, time_scope=scope.scope, as_of=scope.as_of,
    )
    if scope.lower and thesis_id is None:
        count = await thesis_service.earlier_school_pending(session, current, scope.lower, results=True)
        response.headers["X-Earlier-Pending"] = str(count)
    return ok(data, request_id=getattr(request.state, "request_id", None))


@school_router.get("/theses/{thesis_id}/results")
async def school_results(
    thesis_id: UUID,
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
    session: AsyncSession = Depends(get_session),
):
    from app.modules.result import service as result_service

    data = await result_service.school_results(session, current, thesis_id)
    return ok(data, request_id=getattr(request.state, "request_id", None))


@school_router.post("/theses/{thesis_id}:publish")
async def school_publish(
    thesis_id: UUID,
    body: PublishInput,
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
    session: AsyncSession = Depends(get_session),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
):
    from app.modules.result import service as result_service

    cached = await thesis_service.remember_idempotent(
        session, current, idempotency_key, "publish", {"id": str(thesis_id), "version": body.version}
    )
    if cached:
        return ok(cached, request_id=getattr(request.state, "request_id", None))
    thesis = await result_service.publish(session, current, thesis_id, body.version)
    data = await thesis_service.serialize_thesis(session, current, thesis)
    await thesis_service.store_idempotent(
        session, current, idempotency_key, "publish", {"id": str(thesis_id), "version": body.version}, data
    )
    await session.commit()
    return ok(data, request_id=getattr(request.state, "request_id", None))


@student_router.get("/supervisor/theses/published")
async def supervisor_published_theses(
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.SUPERVISOR)),
    session: AsyncSession = Depends(get_session),
    scope: TimeScopeRequest = Depends(time_scope_request),
):
    from app.modules.result import service as result_service

    data = await result_service.list_supervised_published_theses(session, current, time_scope=scope.scope, as_of=scope.as_of)
    return ok(data, request_id=getattr(request.state, "request_id", None))


@student_router.get("/my/theses/{thesis_id}/published-result")
async def my_published_result(
    thesis_id: UUID,
    request: Request,
    current: CurrentUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    from app.modules.result import service as result_service

    data = await result_service.published_result(session, current, thesis_id)
    return ok(data, request_id=getattr(request.state, "request_id", None))


@student_router.post("/my/theses/{thesis_id}/objections")
async def create_objection(
    body: CreateObjection,
    thesis_id: UUID,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key", max_length=128),
    current: CurrentUser = Depends(require_roles(RoleCode.STUDENT)),
    session: AsyncSession = Depends(get_session),
):
    from app.modules.result.objection_service import create_objection as create_obj, serialize

    obj = await create_obj(session, current, thesis_id, body, key=idempotency_key,
                           request_id=getattr(request.state, "request_id", None))
    await session.commit()
    return ok(serialize(obj), request_id=getattr(request.state, "request_id", None))


@student_router.get("/my/theses/{thesis_id}/objections")
async def list_my_objections(
    thesis_id: UUID,
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.STUDENT)),
    session: AsyncSession = Depends(get_session),
):
    from app.modules.result.objection_service import list_mine

    data = await list_mine(session, current, thesis_id)
    return ok(data, request_id=getattr(request.state, "request_id", None))


@school_router.get("/objections")
async def school_objections(
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
    session: AsyncSession = Depends(get_session),
):
    from app.modules.result.objection_service import list_school

    data = await list_school(session, current)
    return ok(data, request_id=getattr(request.state, "request_id", None))


@school_router.get("/objections/{objection_id}/publication")
async def school_objection_publication(
    objection_id: UUID,
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
    session: AsyncSession = Depends(get_session),
):
    from app.modules.result import objection_service

    data = await objection_service.school_objection_publication(session, current, objection_id)
    return ok(data, request_id=getattr(request.state, "request_id", None))


@school_router.post("/objections/{objection_id}:start")
async def school_start_objection(
    objection_id: UUID,
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
    session: AsyncSession = Depends(get_session),
):
    from app.modules.result.objection_service import serialize, start

    obj = await start(session, current, objection_id)
    await session.commit()
    return ok(serialize(obj), request_id=getattr(request.state, "request_id", None))


@school_router.post("/objections/{objection_id}:record-resolution")
async def school_resolve_objection(
    body: ResolveObjection,
    objection_id: UUID,
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
    session: AsyncSession = Depends(get_session),
):
    from app.modules.result.objection_service import resolve, serialize

    obj = await resolve(session, current, objection_id, body)
    await session.commit()
    return ok(serialize(obj), request_id=getattr(request.state, "request_id", None))


class TerminateBody(BaseModel):
    version: int
    reason: str
    expected_content_revision: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")


@school_router.post("/theses/{thesis_id}:terminate")
async def terminate_thesis(
    thesis_id: UUID, body: TerminateBody, request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
    session: AsyncSession = Depends(get_session),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
):
    payload = {"id": str(thesis_id), **body.model_dump(exclude_none=True)}
    await thesis_service.get_school_thesis(session, current, thesis_id)
    cached = await thesis_service.remember_idempotent(session, current, idempotency_key, "terminate", payload)
    if cached:
        return ok(cached, request_id=getattr(request.state, "request_id", None))
    thesis = await thesis_service.terminate(
        session, current, thesis_id, body.version, body.reason, getattr(request.state, "request_id", None),
        expected_content_revision=body.expected_content_revision,
    )
    data = await thesis_service.serialize_thesis(session, current, thesis)
    await thesis_service.store_idempotent(session, current, idempotency_key, "terminate", payload, data)
    await session.commit()
    return ok(data, request_id=getattr(request.state, "request_id", None))


@school_router.get("/review-rule")
async def school_review_rule(
    request: Request,
    current: CurrentUser = Depends(require_roles(RoleCode.SCHOOL_REVIEWER)),
):
    from app.modules.review.rules import pilot_rule_snapshot

    return ok(pilot_rule_snapshot(), request_id=getattr(request.state, "request_id", None))
