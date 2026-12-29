from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import and_, case, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.modules.audit import service as audit
from app.modules.auth.deps import CurrentUser
from app.modules.result.models import ResultPublication, ResultSummary
from app.modules.result.objection_models import Objection
from app.modules.result.service import latest_publication, publication_content, verify_publication_binding
from app.modules.thesis.models import Thesis, ThesisVersion
from app.modules.user.models import StudentEligibility, TenantUserMembership
from app.shared.enums import RoleCode, ThesisStage

OPEN_STATUSES = {"SUBMITTED", "PROCESSING"}


class CreateObjection(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    reason: str = Field(min_length=1)
    request: str = ""
    expected_publication_no: int = Field(default=1, ge=1, strict=True)


class ResolveObjection(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    channel: str
    conclusion: str = Field(min_length=1)


def _hidden() -> AppError:
    return AppError("RESOURCE_NOT_FOUND", 404, "资源不存在或不可见")


def serialize(obj: Objection, *, student_name: str | None = None) -> dict:
    data = {
        "id": str(obj.id),
        "thesis_id": str(obj.thesis_id),
        "publication_no": obj.publication_no,
        "reason": obj.reason,
        "request": obj.request,
        "status": obj.status,
        "created_at": obj.created_at.isoformat(),
        "channel": obj.channel,
        "conclusion": obj.conclusion,
    }
    if student_name is not None:
        data["student_name"] = student_name
    return data


async def _student_thesis(session: AsyncSession, user: CurrentUser, thesis_id: UUID, *, lock=False) -> Thesis:
    thesis = await session.get(Thesis, thesis_id, with_for_update=lock, populate_existing=lock)
    if thesis is None or user.tenant_id != thesis.tenant_id or user.role != RoleCode.STUDENT:
        raise _hidden()
    membership = (
        await session.execute(
            select(TenantUserMembership).where(
                TenantUserMembership.id == thesis.student_membership_id, TenantUserMembership.user_id == user.id
            )
        )
    ).scalar_one_or_none()
    if membership is None:
        raise _hidden()
    return thesis


async def create_objection(
    session: AsyncSession, user: CurrentUser, thesis_id: UUID, body: CreateObjection,
    *, key: str | None = None, request_id: str | None = None,
) -> Objection:
    payload = {"thesis_id": str(thesis_id), **body.model_dump()}
    cached = await audit.replay(session, user, key, "create-objection", payload)
    # Activation of a correction takes the same thesis lock before appending a publication.
    thesis = await _student_thesis(session, user, thesis_id, lock=True)
    if cached:
        existing = await session.get(Objection, UUID(cached["id"]))
        if existing is None or existing.thesis_id != thesis.id or existing.student_membership_id != thesis.student_membership_id:
            raise _hidden()
        return existing
    if thesis.stage != ThesisStage.COMPLETED:
        raise AppError("STATE_TRANSITION_DENIED", 409, "结果发布后才能提出异议")
    _, publication = await latest_publication(session, thesis)
    if publication.publication_no != body.expected_publication_no:
        raise AppError("VERSION_CONFLICT", 409, "评审结果已更新，请核对最新发布后再提交异议")
    statement = insert(Objection).values(
        tenant_id=thesis.tenant_id,
        thesis_id=thesis.id,
        publication_no=publication.publication_no,
        student_membership_id=thesis.student_membership_id,
        reason=body.reason,
        request=body.request,
        status="SUBMITTED",
    ).on_conflict_do_nothing().returning(Objection)
    obj = await session.scalar(statement)
    if obj is None:
        raise AppError("STATE_TRANSITION_DENIED", 409, "已有未办结异议")
    await audit.record(session, user=user, action="create_objection", object_type="objection",
                       object_id=str(obj.id), request_id=request_id,
                       detail={"publication_id": str(publication.id), "publication_no": publication.publication_no})
    await audit.remember(session, user, key, "create-objection", payload, {"id": str(obj.id)})
    return obj


async def list_mine(session: AsyncSession, user: CurrentUser, thesis_id: UUID) -> list[dict]:
    await _student_thesis(session, user, thesis_id)
    rows = list((await session.execute(select(Objection).where(Objection.thesis_id == thesis_id).order_by(
        case((Objection.status.in_(list(OPEN_STATUSES)), 0), else_=1),
        Objection.created_at.desc(), Objection.id.desc(),
    ))).scalars())
    return [serialize(row) for row in rows]


async def list_school(session: AsyncSession, user: CurrentUser) -> list[dict]:
    if user.role != RoleCode.SCHOOL_REVIEWER or user.tenant_id is None:
        raise AppError("ACCESS_DENIED", 403, "无权执行该操作")
    current_no = (
        select(ResultPublication.publication_no)
        .join(ResultSummary, ResultSummary.id == ResultPublication.summary_id)
        .where(ResultSummary.thesis_id == Objection.thesis_id, ResultSummary.tenant_id == Objection.tenant_id)
        .order_by(ResultPublication.publication_no.desc())
        .limit(1)
        .scalar_subquery()
    )
    rows = await session.execute(
        select(Objection, StudentEligibility.student_name, ThesisVersion.title, current_no)
        .select_from(Objection)
        .join(Thesis, Thesis.id == Objection.thesis_id)
        .outerjoin(ThesisVersion, ThesisVersion.id == Thesis.current_version_id)
        .outerjoin(StudentEligibility, and_(
            StudentEligibility.tenant_id == Objection.tenant_id,
            StudentEligibility.student_membership_id == Objection.student_membership_id,
            StudentEligibility.review_batch_id == Thesis.review_batch_id,
        ))
        .where(Objection.tenant_id == user.tenant_id, Thesis.tenant_id == user.tenant_id)
        .order_by(Objection.created_at.desc(), Objection.id.desc())
    )
    return [
        {**serialize(row, student_name=name or ""), "thesis_title": title or "", "current_publication_no": number}
        for row, name, title, number in rows
    ]


async def school_objection_publication(session: AsyncSession, user: CurrentUser, objection_id: UUID) -> dict:
    if user.role != RoleCode.SCHOOL_REVIEWER or user.tenant_id is None:
        raise AppError("ACCESS_DENIED", 403, "无权执行该操作")
    # Only an exact match is meaningful. A legacy NULL must never select the latest release.
    row = (await session.execute(
        select(Thesis, ResultSummary, ResultPublication)
        .select_from(Objection)
        .join(Thesis, Thesis.id == Objection.thesis_id)
        .join(ResultSummary, ResultSummary.thesis_id == Thesis.id)
        .join(ResultPublication, and_(
            ResultPublication.summary_id == ResultSummary.id,
            ResultPublication.publication_no == Objection.publication_no,
        ))
        .where(
            Objection.id == objection_id, Objection.tenant_id == user.tenant_id,
            Thesis.tenant_id == user.tenant_id, ResultSummary.tenant_id == user.tenant_id,
            Thesis.student_membership_id == Objection.student_membership_id,
            Thesis.stage == ThesisStage.COMPLETED,
        )
    )).one_or_none()
    if row is None:
        raise _hidden()
    thesis, summary, publication = row
    verify_publication_binding(thesis, summary, publication)
    return {"objection_id": str(objection_id), **publication_content(publication)}


async def _lock_school_objection(session: AsyncSession, user: CurrentUser, objection_id: UUID) -> Objection:
    if user.role != RoleCode.SCHOOL_REVIEWER or user.tenant_id is None:
        raise AppError("ACCESS_DENIED", 403, "无权执行该操作")
    obj = await session.get(Objection, objection_id, with_for_update=True, populate_existing=True)
    if obj is None or obj.tenant_id != user.tenant_id:
        raise _hidden()
    return obj


async def start(session: AsyncSession, user: CurrentUser, objection_id: UUID) -> Objection:
    obj = await _lock_school_objection(session, user, objection_id)
    if obj.status != "SUBMITTED":
        raise AppError("STATE_TRANSITION_DENIED", 409, "当前状态不允许受理")
    obj.status = "PROCESSING"
    await session.flush()
    return obj


async def resolve(session: AsyncSession, user: CurrentUser, objection_id: UUID, body: ResolveObjection) -> Objection:
    obj = await _lock_school_objection(session, user, objection_id)
    if body.channel not in {"ONLINE", "OFFLINE"}:
        raise AppError("VALIDATION_FAILED", 422, "处理渠道无效")
    if obj.status not in OPEN_STATUSES:
        raise AppError("STATE_TRANSITION_DENIED", 409, "当前状态不允许办结")
    obj.status = "RESOLVED"
    obj.channel = body.channel
    obj.conclusion = body.conclusion
    await session.flush()
    return obj
