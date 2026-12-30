from app.shared.time_scope import apply_thesis_scope
from starlette.concurrency import run_in_threadpool
from app.modules.files.pdf import validated_bytes
import hashlib
import json
from datetime import datetime, timezone
from uuid import UUID

from pydantic import BaseModel, Field
from sqlalchemy import any_, delete, func, literal, select, text, true, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.modules.audit import service as audit_service
from app.modules.auth.deps import CurrentUser
from app.modules.dispatch.projection import current_round_sent, school_correction_state
from app.modules.files.models import FileObject
from app.modules.result.service import school_queue_quality
from app.modules.review.rules import outcome_for_total
from app.modules.tenant import programs
from app.modules.tenant.models import DisciplineCatalog, Organization, ReviewBatch, Tenant
from app.modules.thesis import detector, sensitive_terms
from app.modules.thesis.models import AnonymizationCheck, Thesis, ThesisVersion, ThesisVersionFile
from app.modules.user.models import StudentEligibility, TenantUserMembership
from app.modules.workflow import service as workflow_service
from app.modules.workflow.models import WorkflowEvent
from app.shared.enums import AnonymizationConclusion, FilePurpose, RoleCode, ThesisStage


class _DraftFields(BaseModel):
    program: programs.ProgramKey | None = None
    title: str = Field(min_length=1, max_length=255)
    abstract: str = ""
    discipline_code: str | None = None
    discipline_name: str | None = None
    keywords: list[str] = Field(default_factory=list)


class DraftInput(_DraftFields):
    expected_batch_id: UUID | None = None


class DraftEditInput(_DraftFields):
    expected_content_revision: str = Field(pattern=r"^[0-9a-f]{64}$")


class SubmitInput(BaseModel):
    version: int
    expected_content_revision: str = Field(pattern=r"^[0-9a-f]{64}$")


class WithdrawInput(BaseModel):
    version: int
    reason: str = ""


class ConfirmInput(BaseModel):
    decision: str
    version: int
    reason: str | None = None
    expected_report_id: UUID | None = None


def _hidden() -> AppError:
    return AppError("RESOURCE_NOT_FOUND", 404, "资源不存在或不可见")


def _normalize_keywords(keywords: list[str]) -> list[str]:
    seen: list[str] = []
    for raw in keywords:
        item = raw.strip()
        if item and item not in seen:
            seen.append(item)
    if not (1 <= len(seen) <= 5):
        raise AppError("VALIDATION_FAILED", 422, "关键词需 1 至 5 个且去重")
    return seen


async def _eligibility_for_student(session: AsyncSession, user: CurrentUser) -> StudentEligibility:
    from app.modules.tenant import service as tenant_service

    if user.role != RoleCode.STUDENT or user.tenant_id is None:
        raise AppError("ACCESS_DENIED", 403, "无权执行该操作")
    candidate, _ = await tenant_service.current_student_eligibility(session, user.id, user.tenant_id)
    batch = await tenant_service.get_batch(session, user.tenant_id, candidate.review_batch_id, lock=True)
    membership = (
        await session.execute(
            select(TenantUserMembership).where(
                TenantUserMembership.id == candidate.student_membership_id,
                TenantUserMembership.user_id == user.id,
                TenantUserMembership.tenant_id == user.tenant_id,
                TenantUserMembership.membership_type == "STUDENT",
            ).with_for_update().execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    elig = (
        await session.execute(
            select(StudentEligibility).where(
                StudentEligibility.id == candidate.id,
                StudentEligibility.tenant_id == user.tenant_id,
                StudentEligibility.student_membership_id == candidate.student_membership_id,
                StudentEligibility.review_batch_id == batch.id,
            ).with_for_update().execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if membership is None or not membership.is_active or elig is None or elig.status != "ELIGIBLE" or batch.status != "OPEN":
        raise AppError("ACCESS_DENIED", 403, "当前没有有效送审资格")
    return elig


async def _require_discipline(session: AsyncSession, code: str, name: str) -> None:
    row = (await session.execute(select(DisciplineCatalog).where(DisciplineCatalog.code == code))).scalar_one_or_none()
    if row is None or row.name != name or not row.is_active:
        raise AppError("VALIDATION_FAILED", 422, "送审专业必须选自受控目录")


async def _latest_check(session: AsyncSession, thesis: Thesis) -> AnonymizationCheck | None:
    versions = (
        await session.execute(select(ThesisVersion.id).where(ThesisVersion.thesis_id == thesis.id))
    ).scalars()
    ids = list(versions)
    if not ids:
        return None
    return (
        await session.execute(
            select(AnonymizationCheck)
            .where(AnonymizationCheck.thesis_version_id.in_(ids))
            .order_by(AnonymizationCheck.created_at.desc(), AnonymizationCheck.id.desc())
        )
    ).scalars().first()


async def _events(session: AsyncSession, thesis_id: UUID) -> list[WorkflowEvent]:
    return list(
        (
            await session.execute(
                select(WorkflowEvent)
                .where(WorkflowEvent.thesis_id == thesis_id)
                .order_by(WorkflowEvent.created_at.asc())
            )
        ).scalars()
    )


def allowed_actions(
    role: str,
    thesis: Thesis,
    check: AnonymizationCheck | None,
    submitted_before: bool,
    *,
    has_open_objection: bool = False,
    stale_check: bool = False,
    dispatch_confirmed: bool = False,
) -> list[str]:
    actions: list[str] = []
    if role == RoleCode.STUDENT:
        if thesis.stage == ThesisStage.DRAFT:
            actions.extend(["EDIT_THESIS", "SUBMIT_THESIS"])
            if not submitted_before:
                actions.append("DELETE_DRAFT")
        if thesis.stage in {ThesisStage.SUBMITTED, ThesisStage.PREPARING, ThesisStage.READY_FOR_DISPATCH}:
            actions.append("WITHDRAW_BEFORE_DISPATCH")
        if thesis.stage == ThesisStage.COMPLETED:
            actions.append("VIEW_RESULT")
            if not has_open_objection:
                actions.append("SUBMIT_OBJECTION")
    if role == RoleCode.SCHOOL_REVIEWER and thesis.stage == ThesisStage.PREPARING:
        if not stale_check and check is not None and check.auto_conclusion != AnonymizationConclusion.FAIL:
            actions.append("CONFIRM_ANONYMIZATION")
        actions.append("REJECT_ANONYMIZATION")
    if role == RoleCode.SCHOOL_REVIEWER and thesis.stage == ThesisStage.READY_FOR_DISPATCH and not dispatch_confirmed:
        actions.append("CONFIRM_DISPATCH")
    if role == RoleCode.SCHOOL_REVIEWER and thesis.stage == ThesisStage.RESULT_PROCESSING:
        actions.append("PUBLISH_RESULT")
    if role == RoleCode.SCHOOL_REVIEWER and thesis.stage not in {ThesisStage.COMPLETED, ThesisStage.TERMINATED}:
        actions.append("TERMINATE")
    return actions


def content_revision(version, program, files):
    # Fingerprint the actual editable snapshot, including a cloned version's identity.
    data = [str(version.id), version.title, version.abstract, version.discipline_code,
            version.discipline_name, version.keywords,
            [str(program["catalog_id"]), program["code"]] if program else None,
            sorted((f["purpose"], str(f["file_id"])) for f in files)]
    return hashlib.sha256(json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


async def locked_content_revision(session, version, *, prior_binding=None):
    # Callers already hold the thesis lock, shared by all binding and metadata commands.
    links = (await session.execute(select(ThesisVersionFile.purpose, ThesisVersionFile.file_id)
             .where(ThesisVersionFile.thesis_version_id == version.id))).mappings().all()
    if prior_binding is not None:
        # Reconstruct only the one link changed by this PDF operation for an ACK replay.
        purpose, previous_id = prior_binding
        links = [link for link in links if link["purpose"] != purpose]
        if previous_id is not None:
            links.append({"purpose": purpose, "file_id": previous_id})
    return content_revision(version, await programs.display_choice(session, version.id), links)


async def require_content_revision(session, version, expected):
    if await locked_content_revision(session, version) != expected:
        raise AppError("VERSION_CONFLICT", 409, "论文内容或材料已变更，请重新核对后再操作")


async def serialize_thesis(session: AsyncSession, user: CurrentUser, thesis: Thesis) -> dict:
    detail, = await serialize_theses(session, user, [thesis])
    return detail


async def serialize_theses(session: AsyncSession, user: CurrentUser, theses: list[Thesis]) -> list[dict]:
    """Load one page under the caller's RLS context. Keep each batch's own identity snapshot."""
    if not theses:
        return []
    from app.modules.result.objection_models import Objection
    from app.modules.result.objection_service import OPEN_STATUSES
    from app.modules.tenant.models import SchoolProgramCatalog as Catalog, ThesisProgramChoice as Choice

    ids = [t.id for t in theses]
    inspect = user.role in {RoleCode.STUDENT, RoleCode.SCHOOL_REVIEWER}
    sent = current_round_sent(Thesis) if user.role == RoleCode.SCHOOL_REVIEWER else literal(False)
    objection = select(Objection.id).where(
        Objection.thesis_id == Thesis.id, Objection.status.in_(list(OPEN_STATUSES))
    ).exists()
    # Read generated timestamps in SQL, including immediately after an edit.
    query = (
        select(Thesis.id, ThesisVersion, func.greatest(Thesis.updated_at, ThesisVersion.updated_at).label("updated"),
               StudentEligibility, ReviewBatch, Tenant.name.label("tenant_name"), Organization.name.label("college"),
               sent.label("sent"), objection.label("has_objection"))
        .select_from(Thesis)
        .outerjoin(ThesisVersion, (ThesisVersion.thesis_id == Thesis.id) & (ThesisVersion.id == Thesis.current_version_id))
        .outerjoin(StudentEligibility, (StudentEligibility.tenant_id == Thesis.tenant_id)
                   & (StudentEligibility.student_membership_id == Thesis.student_membership_id)
                   & (StudentEligibility.review_batch_id == Thesis.review_batch_id))
        .outerjoin(ReviewBatch, ReviewBatch.id == Thesis.review_batch_id)
        .outerjoin(Tenant, Tenant.id == Thesis.tenant_id)
        .outerjoin(TenantUserMembership, TenantUserMembership.id == Thesis.student_membership_id)
        .outerjoin(Organization, Organization.id == TenantUserMembership.organization_id)
        .where(Thesis.id == any_(ids))
    )
    if inspect:
        query = (query.outerjoin(Choice, Choice.version_id == Thesis.current_version_id)
                 .outerjoin(Catalog, Catalog.id == Choice.catalog_id)
                 .add_columns(Catalog.id.label("catalog_id"), Catalog.year, Catalog.revision, Choice.code,
                              Catalog.entries[Choice.code]["name"].astext.label("program_name")))
    if user.role == RoleCode.STUDENT and any(t.stage == ThesisStage.COMPLETED for t in theses):
        from app.modules.result.models import ResultPublication, ResultSummary

        # Project only the effective edition and public pending flag, never the request or its notes.
        edition = (select(func.json_build_object(
            "publication_no", ResultPublication.publication_no,
            "correction_pending", func.has_open_review_correction(ResultSummary.round_id),
        )).join_from(ResultSummary, ResultPublication, ResultPublication.summary_id == ResultSummary.id)
            .where(ResultSummary.thesis_id == Thesis.id, Thesis.stage == ThesisStage.COMPLETED)
            .order_by(ResultPublication.publication_no.desc()).limit(1).scalar_subquery())
        query = query.add_columns(edition.label("publication"))
    metadata = {row.id: row for row in await session.execute(query)}
    if len(metadata) != len(set(ids)):
        raise _hidden()

    files, anonymous = {}, {}
    links = (select(ThesisVersionFile, FileObject)
             .join(FileObject, FileObject.id == ThesisVersionFile.file_id)
             .where(ThesisVersionFile.thesis_version_id == any_([t.current_version_id for t in theses]))
             .order_by(ThesisVersionFile.purpose))
    for link, file in await session.execute(links):
        files.setdefault(link.thesis_version_id, []).append({
            "file_id": str(file.id), "purpose": link.purpose, "filename": file.original_filename,
            **({"requires_reupload_for_transform": file.upload_version_id != link.thesis_version_id}
               if user.role == RoleCode.STUDENT else {}),
        })
        if link.purpose == "anonymous":
            anonymous[link.thesis_version_id] = file

    events = {}
    history = select(WorkflowEvent).where(WorkflowEvent.thesis_id == any_(ids)).order_by(WorkflowEvent.created_at)
    for event in await session.scalars(history):
        events.setdefault(event.thesis_id, []).append(event)

    checks = {}
    if inspect:
        latest = (select(ThesisVersion.thesis_id, AnonymizationCheck)
                  .join(AnonymizationCheck, AnonymizationCheck.thesis_version_id == ThesisVersion.id)
                  .where(ThesisVersion.thesis_id == any_(ids)).distinct(ThesisVersion.thesis_id)
                  .order_by(ThesisVersion.thesis_id, AnonymizationCheck.created_at.desc(), AnonymizationCheck.id.desc()))
        checks = dict((await session.execute(latest)).all())

    terms_versions = {}
    result = []
    for thesis in theses:
        row = metadata[thesis.id]
        version = row.ThesisVersion
        check = checks.get(thesis.id)
        pdf = anonymous.get(thesis.current_version_id)
        stale = True
        if sensitive_terms.matches_source(thesis, check, version, row.StudentEligibility, pdf):
            # The term version is school-wide. Only the version, never the terms, lives for this read.
            if thesis.tenant_id not in terms_versions:
                config = await sensitive_terms.matched_terms(session, thesis.id, pdf.id, [])
                terms_versions[thesis.tenant_id] = config["version"]
            stale = check.source_metadata.get("terms_version") != terms_versions[thesis.tenant_id]
        program = None
        if inspect and row.catalog_id:
            program = dict(catalog_id=str(row.catalog_id), year=row.year, revision=row.revision,
                           code=row.code, name=row.program_name)
        result.append(_thesis_data(user, thesis, row, files.get(thesis.current_version_id, []),
                                   events.get(thesis.id, []), check, stale, program))
    return result


def _thesis_data(user, thesis, row, files, events, check, stale_check, program):
    version, batch, elig = row.ThesisVersion, row.ReviewBatch, row.StudentEligibility
    submitted_before = any(e.action == "submit" for e in events)
    has_open_objection = thesis.stage == ThesisStage.COMPLETED and row.has_objection
    dispatch_confirmed = thesis.stage == ThesisStage.READY_FOR_DISPATCH and row.sent
    student_block = None
    if user.role in {RoleCode.STUDENT, RoleCode.SCHOOL_REVIEWER, RoleCode.PLATFORM_REVIEWER} and elig:
        student_block = {
            "name": elig.student_name,
            "student_no": elig.student_no,
            "supervisor_name": elig.supervisor_name,
            "degree_type": elig.degree_type,
            "tenant_name": row.tenant_name or "",
            "college_name": row.college or "",
        }
    # Workflow reasons also include internal notes written on a successful check.
    student_view = user.role == RoleCode.STUDENT
    show_reason = not student_view or thesis.stage in {ThesisStage.DRAFT, ThesisStage.TERMINATED}
    public_actions = {"reject_anonymization", "withdraw", "anonymization_failed", "terminate"}
    return {
        "id": str(thesis.id),
        "stage": thesis.stage,
        "version": thesis.version,
        "updated_at": row.updated.isoformat(),
        **({"publication": row.publication}
           if user.role == RoleCode.STUDENT and thesis.stage == ThesisStage.COMPLETED else {}),
        "return_reason": thesis.return_reason if show_reason else None,
        "allowed_actions": allowed_actions(
            user.role, thesis, check, submitted_before, has_open_objection=has_open_objection,
            stale_check=stale_check, dispatch_confirmed=dispatch_confirmed,
        ),
        **({"draft_eligibility_status": elig.status if elig else None}
           if user.role == RoleCode.STUDENT and thesis.stage == ThesisStage.DRAFT else {}),
        **({"dispatch_confirmed": dispatch_confirmed} if user.role == RoleCode.SCHOOL_REVIEWER else {}),
        "student": student_block,
        "batch_name": batch.name if batch else "",
        "review_batch": {
            "id": str(batch.id), "name": batch.name,
            "end_at": batch.end_at.isoformat() if batch.end_at else None,
        } if batch else None,
        "anonymization": sensitive_terms.serialize_report(
            check, stale_check, include_id=user.role == RoleCode.SCHOOL_REVIEWER or (
                user.role == RoleCode.STUDENT and thesis.stage == ThesisStage.DRAFT and check is not None
                and (check.source_metadata or {}).get('origin') == 'STUDENT' and not stale_check)
        ),
        "current_version": None
        if version is None
        else {
            **({"version_no": version.version_no} if user.role == RoleCode.SCHOOL_REVIEWER else {}),
            **({"school_program": program}
               if user.role in {RoleCode.STUDENT,RoleCode.SCHOOL_REVIEWER} else {}),
            **({"content_revision": content_revision(version, program, files)}
               if student_view or (user.role == RoleCode.SCHOOL_REVIEWER and thesis.stage == ThesisStage.DRAFT) else {}),
            "id": str(version.id),
            "title": version.title,
            "abstract": version.abstract,
            "discipline_code": version.discipline_code,
            "discipline_name": version.discipline_name,
            "keywords": version.keywords,
            "is_editable": version.is_editable,
            "files": files,
        },
        "recent_events": [
            {"action": e.action, "from_stage": e.from_stage, "to_stage": e.to_stage,
             "reason": e.reason if not student_view or e.action in public_actions else None,
             "created_at": e.created_at.isoformat()}
            for e in events
        ],
    }


async def active_thesis_id(session: AsyncSession, elig: StudentEligibility) -> UUID | None:
    """Match the active student/batch uniqueness rule regardless of the list time window."""
    return await session.scalar(
        select(Thesis.id).where(
            Thesis.tenant_id == elig.tenant_id,
            Thesis.student_membership_id == elig.student_membership_id,
            Thesis.review_batch_id == elig.review_batch_id,
            Thesis.stage != ThesisStage.TERMINATED,
            Thesis.draft_abandoned_at.is_(None),
        )
    )


async def create_draft(session: AsyncSession, user: CurrentUser, data: DraftInput) -> Thesis:
    elig = await _eligibility_for_student(session, user)
    if data.expected_batch_id is not None and data.expected_batch_id != elig.review_batch_id:
        raise AppError("VERSION_CONFLICT", 409, "送审批次已变更，请刷新后重新核对批次和专业。")
    data.discipline_code,data.discipline_name = await programs.resolve(session,elig.review_batch_id,user.tenant_id,data.program,data.discipline_code,data.discipline_name,required=True)
    await _require_discipline(session, data.discipline_code, data.discipline_name)
    from app.modules.tenant.catalog_service import require_school_discipline
    await require_school_discipline(session, user.tenant_id, data.discipline_code)
    keywords = _normalize_keywords(data.keywords)
    existing_id = await active_thesis_id(session, elig)
    if existing_id:
        raise AppError("VERSION_CONFLICT", 409, "本批次已有有效论文", details={"id": str(existing_id)})
    thesis = Thesis(
        tenant_id=elig.tenant_id,
        student_membership_id=elig.student_membership_id,
        review_batch_id=elig.review_batch_id,
        stage=ThesisStage.DRAFT,
        submission_source="STUDENT",
        version=1,
    )
    session.add(thesis)
    await session.flush()
    version = ThesisVersion(
        thesis_id=thesis.id,
        tenant_id=thesis.tenant_id,
        version_no=1,
        title=data.title,
        abstract=data.abstract,
        discipline_code=data.discipline_code,
        discipline_name=data.discipline_name,
        keywords=keywords,
        is_editable=True,
    )
    session.add(version)
    await session.flush()
    if data.program:
        programs.store_choice(session,version,data.program)
    thesis.current_version_id = version.id
    await audit_service.record(
        session, user=user, action="create_draft", object_type="thesis", object_id=str(thesis.id)
    )
    await session.flush()
    return thesis


async def _active_thesis_by_id(session: AsyncSession, thesis_id: UUID, for_update: bool) -> Thesis | None:
    # A 0028 database can still read the original snapshot and refuse an uninstalled
    # return trigger. Only primary-key lookups need a column-name-independent test.
    # 0033 refuses downgrade if any tombstones exist. RLS always applies.
    row = Thesis.__table__.table_valued()
    q = select(Thesis).where(Thesis.id == thesis_id,
        func.jsonb_extract_path_text(func.to_jsonb(row), "draft_abandoned_at").is_(None))
    if for_update:
        q = q.with_for_update()
    return await session.scalar(q.execution_options(populate_existing=True))


async def get_student_thesis(
    session: AsyncSession, user: CurrentUser, thesis_id: UUID, *, for_update: bool = False
) -> Thesis:
    thesis = await _active_thesis_by_id(session, thesis_id, for_update)
    if thesis is None or user.tenant_id != thesis.tenant_id or user.role != RoleCode.STUDENT:
        raise _hidden()
    membership = (
        await session.execute(
            select(TenantUserMembership).where(
                TenantUserMembership.id == thesis.student_membership_id,
                TenantUserMembership.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    if membership is None:
        raise _hidden()
    return thesis


async def list_student_theses(session: AsyncSession, user: CurrentUser, *, time_scope="all", as_of=None) -> list[Thesis]:
    if user.role != RoleCode.STUDENT or user.tenant_id is None:
        raise AppError("ACCESS_DENIED", 403, "无权执行该操作")
    membership = (
        await session.execute(
            select(TenantUserMembership).where(
                TenantUserMembership.user_id == user.id, TenantUserMembership.tenant_id == user.tenant_id
            )
        )
    ).scalar_one_or_none()
    if membership is None:
        return []
    return list(
        (
            await session.execute(
                apply_thesis_scope(select(Thesis).where(Thesis.student_membership_id == membership.id, Thesis.draft_abandoned_at.is_(None)).order_by(Thesis.created_at.desc()), time_scope, as_of)
            )
        ).scalars()
    )


async def patch_draft(session: AsyncSession, user: CurrentUser, thesis_id: UUID, data: DraftEditInput) -> Thesis:
    thesis = await get_student_thesis(session, user, thesis_id, for_update=True)
    if thesis.stage != ThesisStage.DRAFT:
        raise AppError("STATE_TRANSITION_DENIED", 409, "当前状态不允许编辑")
    version = await session.get(ThesisVersion, thesis.current_version_id, populate_existing=True)
    if version is None or not version.is_editable:
        raise AppError("STATE_TRANSITION_DENIED", 409, "当前版本不可编辑")
    await require_content_revision(session, version, data.expected_content_revision)
    changed = (version.discipline_code,version.discipline_name) != (data.discipline_code,data.discipline_name)
    if changed or data.program:
        data.discipline_code,data.discipline_name = await programs.resolve(session,thesis.review_batch_id,user.tenant_id,data.program,
                               data.discipline_code,data.discipline_name,required=changed)
    if changed:
        await _require_discipline(session, data.discipline_code, data.discipline_name)
        from app.modules.tenant.catalog_service import require_school_discipline
        await require_school_discipline(session, user.tenant_id, data.discipline_code)
    version.title = data.title
    version.abstract = data.abstract
    version.discipline_code = data.discipline_code
    version.discipline_name = data.discipline_name
    version.keywords = _normalize_keywords(data.keywords)
    await session.flush()
    if data.program:
        selected = await programs.choice(session,version.id)
        if selected:
            selected.code = data.program.code
        else:
            programs.store_choice(session,version,data.program)
        await session.flush()
    return thesis


async def _clone_editable_version(session: AsyncSession, thesis: Thesis) -> ThesisVersion:
    old = await session.get(ThesisVersion, thesis.current_version_id, populate_existing=True)
    if old is None:
        raise AppError("VALIDATION_FAILED", 422, "缺少论文版本")
    old.is_editable = False
    new = ThesisVersion(
        thesis_id=thesis.id,
        tenant_id=thesis.tenant_id,
        version_no=old.version_no + 1,
        title=old.title,
        abstract=old.abstract,
        discipline_code=old.discipline_code,
        discipline_name=old.discipline_name,
        keywords=old.keywords,
        is_editable=True,
    )
    session.add(new)
    await session.flush()
    selected = await programs.choice(session,old.id)
    if selected:
        programs.store_choice(session,new,selected)
    files = (
        await session.execute(select(ThesisVersionFile).where(ThesisVersionFile.thesis_version_id == old.id))
    ).scalars()
    for link in files:
        session.add(ThesisVersionFile(thesis_version_id=new.id, thesis_id=thesis.id,
                                      tenant_id=thesis.tenant_id, file_id=link.file_id,
                                      purpose=link.purpose))
    thesis.current_version_id = new.id
    await session.flush()
    return new


async def submit(session: AsyncSession, user: CurrentUser, thesis_id: UUID, expected_version: int, request_id: str | None, expected_content_revision: str) -> Thesis:
    locked = await get_student_thesis(session, user, thesis_id, for_update=True)
    elig = (await session.execute(select(StudentEligibility).where(
        StudentEligibility.student_membership_id == locked.student_membership_id,
        StudentEligibility.review_batch_id == locked.review_batch_id,
    ))).scalar_one_or_none()
    if elig is None:
        raise AppError("VALIDATION_FAILED", 422, "论文缺少原批次送审资格")
    if locked.stage != ThesisStage.DRAFT:
        raise AppError("STATE_TRANSITION_DENIED", 409, "当前状态不允许提交")
    version = await session.get(ThesisVersion, locked.current_version_id, populate_existing=True)
    if version is None:
        raise AppError("VALIDATION_FAILED", 422, "缺少论文版本")
    await require_content_revision(session, version, expected_content_revision)
    await _require_discipline(session, version.discipline_code, version.discipline_name)
    from app.modules.tenant.catalog_service import require_school_discipline
    await require_school_discipline(session, user.tenant_id, version.discipline_code)
    selected = await programs.choice(session,version.id)
    if selected:
        await programs.resolve(session,locked.review_batch_id,user.tenant_id,selected,version.discipline_code,
                               version.discipline_name,required=True)
    files = {
        link.purpose: link
        for link in (
            await session.execute(
                select(ThesisVersionFile).where(ThesisVersionFile.thesis_version_id == version.id)
            )
        ).scalars()
    }
    if FilePurpose.ORIGINAL not in files or FilePurpose.ANONYMOUS not in files:
        raise AppError("VALIDATION_FAILED", 422, "必须上传原始版和匿名版")
    checked = {}
    for purpose in (FilePurpose.ORIGINAL, FilePurpose.ANONYMOUS):
        obj = await session.get(FileObject, files[purpose].file_id, populate_existing=True)
        if obj is None or obj.completed_at is None:
            raise AppError("FILE_NOT_READY", 409, "文件尚未上传完成")
        # create_report parses the anonymous PDF in this same transaction.
        checked[purpose] = (obj, await run_in_threadpool(validated_bytes, obj, parse_pdf=purpose == FilePurpose.ORIGINAL))
    await workflow_service.transition(
        session,
        thesis=locked,
        to_stage=ThesisStage.SUBMITTED,
        action="submit",
        actor=user,
        expected_version=expected_version,
        request_id=request_id,
    )
    version.is_editable = False
    version.submitted_at = datetime.now(timezone.utc)
    await workflow_service.transition(
        session,
        thesis=locked,
        to_stage=ThesisStage.PREPARING,
        action="start_anonymization",
        actor=user,
        request_id=request_id,
    )
    anonymous, body = checked[FilePurpose.ANONYMOUS]
    report = await sensitive_terms.create_report(session, user, locked, version, elig, anonymous, body,
                                                 origin="SUBMISSION")
    conclusion = report.auto_conclusion
    if conclusion == AnonymizationConclusion.FAIL:
        await workflow_service.transition(
            session,
            thesis=locked,
            to_stage=ThesisStage.DRAFT,
            action="anonymization_failed",
            actor=user,
            reason="ANONYMIZATION_FAILED",
            request_id=request_id,
        )
        await _clone_editable_version(session, locked)
    await audit_service.record(
        session, user=user, action="submit", object_type="thesis", object_id=str(locked.id)
    )
    await session.flush()
    return locked


async def withdraw(session: AsyncSession, user: CurrentUser, thesis_id: UUID, expected_version: int, reason: str) -> Thesis:
    from app.modules.dispatch.models import ReviewRound
    from app.shared.enums import RoundStatus

    locked = await get_student_thesis(session, user, thesis_id, for_update=True)
    await workflow_service.transition(
        session,
        thesis=locked,
        to_stage=ThesisStage.DRAFT,
        action="withdraw",
        actor=user,
        reason=reason or "withdraw",
        expected_version=expected_version,
    )
    await session.execute(update(ReviewRound).where(
        ReviewRound.thesis_id == locked.id,
        ReviewRound.thesis_version_id == locked.current_version_id,
        ReviewRound.status == RoundStatus.CREATED,
    ).values(status=RoundStatus.CANCELLED))
    await _clone_editable_version(session, locked)
    return locked


async def delete_draft(session: AsyncSession, user: CurrentUser, thesis_id: UUID, expected_revision: str) -> None:
    thesis = await get_student_thesis(session, user, thesis_id, for_update=True)
    events = await _events(session, thesis.id)
    if any(e.action == "submit" for e in events) or thesis.stage != ThesisStage.DRAFT:
        raise AppError("STATE_TRANSITION_DENIED", 409, "已提交过的论文不能删除")
    version = await session.get(ThesisVersion, thesis.current_version_id, populate_existing=True)
    if version is None or not version.is_editable:
        raise AppError("STATE_TRANSITION_DENIED", 409, "当前版本不可删除")
    await require_content_revision(session, version, expected_revision)
    from app.modules.files.transform_models import PdfTransformOperation
    has_provenance = await session.scalar(select(
        select(AnonymizationCheck.id).join(ThesisVersion, ThesisVersion.id == AnonymizationCheck.thesis_version_id)
        .where(ThesisVersion.thesis_id == thesis_id).exists() |
        select(PdfTransformOperation.id).where(PdfTransformOperation.thesis_id == thesis_id).exists()
    ))
    if has_provenance:
        # A regular UPDATE ... WHERE id requires SELECT on the new (hidden) row.
        # A positioned update uses the exact locked row and ordinary UPDATE RLS.
        await session.execute(text('DECLARE abandon_draft NO SCROLL CURSOR FOR '
            'SELECT id FROM theses WHERE id=:id AND draft_abandoned_at IS NULL FOR UPDATE'), {'id': thesis_id})
        if (await session.execute(text('FETCH NEXT FROM abandon_draft'))).scalar_one_or_none() != thesis_id:
            raise _hidden()
        changed = await session.execute(text('UPDATE theses SET draft_abandoned_at=now() WHERE CURRENT OF abandon_draft'))
        await session.execute(text('CLOSE abandon_draft'))
        if changed.rowcount != 1:
            raise _hidden()
        await audit_service.record(session, user=user, action="delete_draft", object_type="thesis", object_id=str(thesis_id))
        return
    version_ids = list((await session.execute(
        select(ThesisVersion.id).where(ThesisVersion.thesis_id == thesis.id)
    )).scalars())
    await session.execute(delete(ThesisVersionFile).where(ThesisVersionFile.thesis_version_id.in_(version_ids)))
    # Keep file bytes and audit history; detached uploads can no longer write to a draft.
    await session.execute(update(FileObject).where(FileObject.thesis_id == thesis.id)
                          .values(upload_version_id=None, thesis_id=None))
    thesis.current_version_id = None
    await session.flush()
    await session.execute(delete(ThesisVersion).where(ThesisVersion.id.in_(version_ids)))
    await audit_service.record(session, user=user, action="delete_draft", object_type="thesis", object_id=str(thesis.id))
    await session.delete(thesis)
    await session.flush()


async def earlier_school_pending(session: AsyncSession, user: CurrentUser, before: datetime, *, results: bool) -> int:
    """Count papers outside the window, independent of the current list filters."""
    if user.role != RoleCode.SCHOOL_REVIEWER or user.tenant_id is None:
        raise AppError("ACCESS_DENIED", 403, "无权执行该操作")
    if results:
        # A correction takes precedence over the stage, including before first publication.
        state = func.coalesce(school_correction_state(Thesis.id), Thesis.stage)
        pending = Thesis.stage.in_([ThesisStage.RESULT_PROCESSING, ThesisStage.COMPLETED]) & state.in_(
            [ThesisStage.RESULT_PROCESSING, "AWAITING_SCHOOL"]
        )
    else:
        pending = Thesis.stage.in_([ThesisStage.READY_FOR_DISPATCH, ThesisStage.UNDER_REVIEW]) & current_round_sent(Thesis)
    return await session.scalar(select(func.count()).select_from(Thesis).where(
        Thesis.tenant_id == user.tenant_id, Thesis.draft_abandoned_at.is_(None), Thesis.created_at < before, pending,
    ))


async def school_result_queue(session: AsyncSession, user: CurrentUser, *, thesis_id: UUID | None,
                              time_scope: str, as_of: datetime) -> list[dict]:
    if user.role != RoleCode.SCHOOL_REVIEWER or user.tenant_id is None:
        raise AppError("ACCESS_DENIED", 403, "无权执行该操作")
    quality = school_queue_quality()
    query = (
        select(Thesis, ThesisVersion.title, ThesisVersion.discipline_name, ReviewBatch.name, ReviewBatch.code,
               school_correction_state(Thesis.id), quality.c.total, quality.c.rule, quality.c.codes)
        .join(ThesisVersion, (ThesisVersion.id == Thesis.current_version_id) & (ThesisVersion.thesis_id == Thesis.id))
        .join(ReviewBatch, (ReviewBatch.id == Thesis.review_batch_id) & (ReviewBatch.tenant_id == Thesis.tenant_id))
        .outerjoin(quality, true())
        .where(Thesis.tenant_id == user.tenant_id, Thesis.draft_abandoned_at.is_(None),
               Thesis.stage.in_([ThesisStage.RESULT_PROCESSING, ThesisStage.COMPLETED]))
        .order_by(Thesis.updated_at.desc(), Thesis.id.desc())
    )
    if thesis_id is not None:
        query = query.where(Thesis.id == thesis_id)
    rows = await session.execute(apply_thesis_scope(query, time_scope, as_of))
    return [
        {
            "id": str(thesis.id),
            "stage": thesis.stage,
            "review_batch": {"id": str(thesis.review_batch_id), "name": batch_name, "code": batch_code},
            "current_version": {"title": title, "discipline_name": discipline},
            "correction_state": correction,
            "quality": {"total": total, "outcome": outcome_for_total(rule, total)["code"],
                        "check_codes": codes} if total is not None else None,
            "allowed_actions": [action for action in allowed_actions(user.role, thesis, None, False)
                                if action == "PUBLISH_RESULT" and not correction],
        }
        for thesis, title, discipline, batch_name, batch_code, correction, total, rule, codes in rows
    ]


async def preparation_queue(session: AsyncSession, user: CurrentUser, *, time_scope="all", as_of=None) -> list[dict]:
    """School intake summaries. Decisions always use a fresh authorized detail."""
    from sqlalchemy.orm import aliased
    from app.modules.tenant.models import SchoolProgramCatalog as Catalog, ThesisProgramChoice as Choice
    from app.modules.thesis.models import TenantSensitiveTerms

    if user.role != RoleCode.SCHOOL_REVIEWER or user.tenant_id is None:
        raise AppError("ACCESS_DENIED", 403, "无权执行该操作")
    historical = aliased(ThesisVersion)
    source = AnonymizationCheck.source_metadata
    latest = (
        select(AnonymizationCheck.auto_conclusion, historical.version_no,
               source["terms_version"].as_integer().label("checked_rules"),
               ((source["detector_version"].astext == detector.DETECTOR_VERSION)
                & source["file_id"].astext.is_not(None) & source["file_sha256"].astext.is_not(None)
                & source["input_sha256"].astext.is_not(None)).label("known_source"),
               source["title_status"].astext.label("title_status"),
               func.jsonb_array_length(source["format_check"]["issues"]).label("format_issue_count"))
        .join(historical, historical.id == AnonymizationCheck.thesis_version_id)
        .where(historical.thesis_id == Thesis.id)
        .order_by(AnonymizationCheck.created_at.desc(), AnonymizationCheck.id.desc())
        .correlate(Thesis).limit(1).lateral()
    )
    updated = func.greatest(Thesis.updated_at, ThesisVersion.updated_at)
    query = (
        select(Thesis.id, Thesis.stage, updated.label("updated_at"),
               Thesis.current_version_id, ThesisVersion.version_no, ThesisVersion.title, ThesisVersion.discipline_code,
               ThesisVersion.discipline_name, StudentEligibility.student_name, StudentEligibility.student_no,
               ReviewBatch.id.label("batch_id"), ReviewBatch.name.label("batch_name"),
               Choice.code, Catalog.entries[Choice.code]["name"].astext.label("program_name"),
               latest.c.auto_conclusion.label("conclusion"), latest.c.version_no.label("checked_version_no"),
               latest.c.title_status, latest.c.format_issue_count, latest.c.checked_rules, latest.c.known_source,
               TenantSensitiveTerms.version.label("rules_version"), current_round_sent(Thesis).label("sent"))
        .select_from(Thesis)
        .outerjoin(latest, true())
        .outerjoin(TenantSensitiveTerms, TenantSensitiveTerms.tenant_id == Thesis.tenant_id)
        .outerjoin(ThesisVersion, ThesisVersion.id == Thesis.current_version_id)
        .join(ReviewBatch, (ReviewBatch.id == Thesis.review_batch_id) & (ReviewBatch.tenant_id == user.tenant_id))
        .outerjoin(StudentEligibility, (StudentEligibility.tenant_id == Thesis.tenant_id)
                   & (StudentEligibility.student_membership_id == Thesis.student_membership_id)
                   & (StudentEligibility.review_batch_id == Thesis.review_batch_id))
        .outerjoin(Choice, Choice.version_id == Thesis.current_version_id)
        .outerjoin(Catalog, Catalog.id == Choice.catalog_id)
        .where(Thesis.tenant_id == user.tenant_id, Thesis.draft_abandoned_at.is_(None))
        .order_by(updated.desc(), Thesis.id)
    )
    rows = await session.execute(apply_thesis_scope(query, time_scope, as_of))

    def current_check(row):
        # A draft can change title and material without changing its version number.
        return bool(row.stage != ThesisStage.DRAFT and row.known_source
                    and row.checked_version_no == row.version_no
                    and row.checked_rules == (row.rules_version or 0))

    return [{
        "id": str(row.id), "stage": row.stage, "updated_at": row.updated_at.isoformat(),
        "dispatch_confirmed": row.stage == ThesisStage.READY_FOR_DISPATCH and row.sent,
        "review_batch": {"id": str(row.batch_id), "name": row.batch_name},
        "student": {"name": row.student_name, "student_no": row.student_no} if row.student_no else None,
        "version_no": row.version_no, "checked_version_no": row.checked_version_no,
        "anonymization": {"auto_conclusion": row.conclusion},
        "title_not_found": row.title_status == "TITLE_NOT_FOUND" and current_check(row),
        "title_unchecked": row.title_status == "NOT_CHECKED" and current_check(row),
        "rules_changed": row.stage == ThesisStage.PREPARING and not current_check(row),
        "format_issue_count": row.format_issue_count or 0,
        "current_version": {
            "id": str(row.current_version_id), "title": row.title,
            "discipline_code": row.discipline_code, "discipline_name": row.discipline_name,
            "school_program": {"code": row.code, "name": row.program_name} if row.code else None,
        } if row.current_version_id else None,
    } for row in rows]


async def list_school_theses(session: AsyncSession, user: CurrentUser, *, time_scope="all", as_of=None) -> list[Thesis]:
    if user.role != RoleCode.SCHOOL_REVIEWER or user.tenant_id is None:
        raise AppError("ACCESS_DENIED", 403, "无权执行该操作")
    return list(
        (
            await session.execute(
                apply_thesis_scope(select(Thesis).where(Thesis.tenant_id == user.tenant_id, Thesis.draft_abandoned_at.is_(None)).order_by(Thesis.updated_at.desc()), time_scope, as_of)
            )
        ).scalars()
    )


async def get_school_thesis(session: AsyncSession, user: CurrentUser, thesis_id: UUID, *, for_update: bool = False) -> Thesis:
    if user.role != RoleCode.SCHOOL_REVIEWER or user.tenant_id is None:
        raise AppError("ACCESS_DENIED", 403, "无权执行该操作")
    thesis = await _active_thesis_by_id(session, thesis_id, for_update)
    if thesis is None or thesis.tenant_id != user.tenant_id:
        raise _hidden()
    return thesis


async def terminate(
    session: AsyncSession, user: CurrentUser, thesis_id: UUID, expected_version: int, reason: str,
    request_id: str | None, *, expected_content_revision: str | None = None,
) -> Thesis:
    from app.modules.dispatch.models import ExpertTask, ReviewRound
    from app.shared.enums import ExpertTaskStatus, RoundStatus

    thesis = await get_school_thesis(session, user, thesis_id, for_update=True)
    if not reason.strip():
        raise AppError("VALIDATION_FAILED", 422, "终止必须填写原因")
    if thesis.stage == ThesisStage.DRAFT:
        version = await session.get(ThesisVersion, thesis.current_version_id, populate_existing=True)
        if version is None or not expected_content_revision:
            raise AppError("VERSION_CONFLICT", 409, "请重新核对草稿后再终止")
        await require_content_revision(session, version, expected_content_revision)
    await workflow_service.transition(session, thesis=thesis, to_stage=ThesisStage.TERMINATED,
        action="terminate", actor=user, reason=reason.strip(), expected_version=expected_version, request_id=request_id)
    rounds = list((await session.execute(select(ReviewRound).where(ReviewRound.thesis_id == thesis.id)
        .execution_options(populate_existing=True))).scalars())
    for round_ in rounds:
        if round_.status in {RoundStatus.CREATED, RoundStatus.ACTIVE, RoundStatus.RESULT_READY}:
            round_.status = RoundStatus.CANCELLED
        tasks = (await session.execute(select(ExpertTask).where(ExpertTask.round_id == round_.id,
            ExpertTask.status.in_([ExpertTaskStatus.INVITED, ExpertTaskStatus.IN_REVIEW]))
            .with_for_update().execution_options(populate_existing=True))).scalars()
        for task in tasks:
            task.status = ExpertTaskStatus.CANCELLED
            task.version += 1
    await audit_service.record(session, user=user, action="terminate", object_type="thesis",
        object_id=str(thesis.id), request_id=request_id, detail={"reason": reason.strip()})
    await session.flush()
    return thesis


async def confirm_anonymization(
    session: AsyncSession, user: CurrentUser, thesis_id: UUID, body: ConfirmInput, request_id: str | None
) -> Thesis:
    locked = await get_school_thesis(session, user, thesis_id, for_update=True)
    check = await _latest_check(session, locked)
    if body.decision == "PASS":
        if locked.stage != ThesisStage.PREPARING:
            raise AppError("STATE_TRANSITION_DENIED", 409, "当前状态不允许确认")
        if check is not None and check.id != body.expected_report_id:
            raise AppError("VERSION_CONFLICT", 409, "检测报告已变化，请重新核对后确认")
        if check is None or check.auto_conclusion == AnonymizationConclusion.FAIL:
            raise AppError("ANONYMIZATION_FAILED", 422, "匿名检测未通过，不能确认送审")
        if await sensitive_terms.is_stale(session, locked, check):
            raise AppError("VERSION_CONFLICT", 409, "检测依据已变化，请重新检测后确认")
        anonymous = await sensitive_terms.anonymous_file(session, locked)
        await run_in_threadpool(validated_bytes, anonymous)
        if any(f.get("kind") == "SCHOOL_TERM" and f.get("severity") == "WARN" for f in check.findings) and not (body.reason or "").strip():
            raise AppError("VALIDATION_FAILED", 422, "确认学校词表提示需填写人工核验理由")
        check.manual_conclusion = AnonymizationConclusion.PASS
        await workflow_service.transition(
            session,
            thesis=locked,
            to_stage=ThesisStage.READY_FOR_DISPATCH,
            action="confirm_anonymization",
            actor=user,
            reason=body.reason,
            expected_version=body.version,
            request_id=request_id,
        )
    elif body.decision == "REJECT":
        if not (body.reason or "").strip():
            raise AppError("VALIDATION_FAILED", 422, "退回必须填写原因")
        # A manual return is still possible without a report. Page references
        # generated from a report must not outlive that report or its inputs.
        if body.expected_report_id is not None and (
            check is None or check.id != body.expected_report_id
            or await sensitive_terms.is_stale(session, locked, check)
        ):
            raise AppError("VERSION_CONFLICT", 409, "退回意见引用的报告已变化，请重新核对")
        source_version_id = locked.current_version_id
        if check:
            check.manual_conclusion = AnonymizationConclusion.FAIL
        await workflow_service.transition(
            session,
            thesis=locked,
            to_stage=ThesisStage.DRAFT,
            action="reject_anonymization",
            actor=user,
            reason=body.reason,
            expected_version=body.version,
            request_id=request_id,
        )
        # 0029 copies the old version and file links atomically with the stage change.
        await session.refresh(locked, attribute_names=["current_version_id"])
        if locked.current_version_id == source_version_id:
            raise AppError("RETURN_COPY_UNAVAILABLE", 503, "退回版本未生成，请联系管理员核对数据库迁移后重试")
    else:
        raise AppError("VALIDATION_FAILED", 422, "无效的审核决定")
    await audit_service.record(
        session, user=user, action="confirm_anonymization", object_type="thesis", object_id=str(locked.id)
    )
    return locked


async def remember_idempotent(session: AsyncSession, user: CurrentUser, key: str | None, route: str, payload: dict) -> dict | None:
    return await audit_service.replay(session, user, key, route, payload)


async def store_idempotent(
    session: AsyncSession, user: CurrentUser, key: str | None, route: str, payload: dict, response_body: dict, code: int = 200
) -> None:
    await audit_service.remember(
        session, user, key, route, payload, response_body, code
    )
