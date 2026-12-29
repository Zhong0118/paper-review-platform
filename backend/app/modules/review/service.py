from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictInt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.modules.dispatch.models import ExpertTask, ReviewRound
from app.modules.thesis.models import Thesis
from app.modules.dispatch.service import get_task_for_expert
from app.modules.auth.deps import CurrentUser
from app.modules.review.models import ReviewDraft, ReviewResultVersion
from app.shared.enums import ExpertTaskStatus, ThesisStage, RoundStatus

from app.modules.review.rules import validate_rule_snapshot


class ReviewDraftPayload(BaseModel):
    # A cleared field must survive a full draft replacement without becoming a zero.
    topicValue: StrictInt | None
    literatureTheory: StrictInt | None
    methodology: StrictInt | None
    innovation: StrictInt | None
    writingStandards: StrictInt | None
    resultsWorkload: StrictInt | None
    recommendation: str = ""
    strengths: str = ""
    issues: str = ""
    revisionAdvice: str = ""
    overallComment: str = ""
    evaluations: dict[str, str] = Field(default_factory=dict)


class ReviewDraftWrite(ReviewDraftPayload):
    expected_revision: StrictInt = Field(ge=0)


class ReviewPayload(ReviewDraftPayload):
    topicValue: StrictInt
    literatureTheory: StrictInt
    methodology: StrictInt
    innovation: StrictInt
    writingStandards: StrictInt
    resultsWorkload: StrictInt


class CheckAck(BaseModel):
    model_config = ConfigDict(extra='forbid')
    payload_hash: str = Field(pattern=r'^[0-9a-f]{64}$')
    rule_version: str = Field(min_length=1, max_length=200)
    codes: list[str] = Field(max_length=64)


class ReviewSubmission(ReviewPayload):
    # Legacy direct final submissions are safe only if no draft exists.
    expected_revision: StrictInt = Field(default=0, ge=0)
    check_ack: CheckAck | None = None


def validate_score_ranges(payload: ReviewDraftPayload, rule_snapshot: dict) -> None:
    rule = validate_rule_snapshot(rule_snapshot)
    for dimension in rule["dimensions"]:
        key, max_score = dimension["key"], dimension["max_score"]
        value = getattr(payload, key)
        if value is not None and not 0 <= value <= max_score:
            raise AppError("VALIDATION_FAILED", 422, f"{key} 分值应在 0–{max_score} 之间")


def validate_for_submit(payload: ReviewPayload, rule_snapshot: dict) -> None:
    validate_score_ranges(payload, rule_snapshot)
    if not payload.overallComment.strip():
        raise AppError("VALIDATION_FAILED", 422, "总体评价为必填项")
    if not payload.issues.strip():
        raise AppError("VALIDATION_FAILED", 422, "主要问题为必填项")
    if not payload.revisionAdvice.strip():
        raise AppError("VALIDATION_FAILED", 422, "修改建议为必填项")


def total_score(payload: ReviewPayload, rule_snapshot: dict) -> int:
    rule = validate_rule_snapshot(rule_snapshot)
    return sum(getattr(payload, dimension["key"]) for dimension in rule["dimensions"])


async def get_draft(session: AsyncSession, user: CurrentUser, task_id: UUID) -> dict:
    await get_task_for_expert(session, user, task_id)
    draft = (await session.execute(select(ReviewDraft).where(ReviewDraft.task_id == task_id))).scalar_one_or_none()
    return {**draft.payload, "revision": draft.revision} if draft else {"revision": 0}


async def get_result(session: AsyncSession, user: CurrentUser, task_id: UUID) -> dict:
    task = await get_task_for_expert(session, user, task_id)
    if task.status != ExpertTaskStatus.SUBMITTED:
        raise AppError("RESOURCE_NOT_FOUND", 404, "资源不存在或不可见")
    result = (await session.execute(select(ReviewResultVersion).where(
        ReviewResultVersion.task_id == task_id, ReviewResultVersion.is_current.is_(True),
    ))).scalar_one_or_none()
    if result is None:
        raise AppError("RESOURCE_NOT_FOUND", 404, "资源不存在或不可见")
    from app.modules.review.correction_service import effective_revision
    revision = await effective_revision(session, task_id)
    result = revision or result
    return {**result.comments, **result.scores}


def _check_revision(expected: int, current: int) -> None:
    if expected != current:
        raise AppError("VERSION_CONFLICT", 409, "草稿已在其他窗口更新",
                       {"expected_revision": expected, "current_revision": current})


async def save_draft(session: AsyncSession, user: CurrentUser, task_id: UUID, payload: ReviewDraftWrite) -> dict:
    task = await get_task_for_expert(session, user, task_id, for_update=True)
    if task.status != ExpertTaskStatus.IN_REVIEW:
        raise AppError("STATE_TRANSITION_DENIED", 409, "当前状态不允许保存草稿")
    rule = await session.scalar(select(ReviewRound.rule_snapshot).where(ReviewRound.id == task.round_id))
    validate_score_ranges(payload, rule)
    data = payload.model_dump(exclude={"expected_revision"})
    # The same parent lock serializes first INSERT, updates and final submission.
    draft = (await session.execute(select(ReviewDraft).where(ReviewDraft.task_id == task_id)
                                   .execution_options(populate_existing=True))).scalar_one_or_none()
    revision = draft.revision if draft else 0
    if draft and revision == payload.expected_revision + 1 and draft.payload == data:
        return {**data, "revision": revision}
    _check_revision(payload.expected_revision, revision)
    if draft:
        draft.payload = data
        draft.revision = revision + 1
    else:
        session.add(ReviewDraft(task_id=task_id, payload=data, revision=1))
    await session.flush()
    return {**data, "revision": revision + 1}


async def submit_final(session: AsyncSession, user: CurrentUser, task_id: UUID, payload: ReviewPayload, check_ack: dict | None = None, expected_revision: int = 0) -> dict:
    task = await get_task_for_expert(session, user, task_id, for_update=True)
    if task.status != ExpertTaskStatus.IN_REVIEW:
        raise AppError("STATE_TRANSITION_DENIED", 409, "当前状态不允许最终提交")
    current_revision = await session.scalar(select(ReviewDraft.revision).where(ReviewDraft.task_id == task_id))
    _check_revision(expected_revision, current_revision or 0)
    round_ = await session.get(ReviewRound, task.round_id, populate_existing=True)
    thesis = await session.get(Thesis, round_.thesis_id) if round_ else None
    if (thesis is None or thesis.stage != ThesisStage.UNDER_REVIEW
            or round_.thesis_version_id != thesis.current_version_id or round_.status != RoundStatus.ACTIVE):
        raise AppError("STATE_TRANSITION_DENIED", 409, "当前轮次不允许最终提交")
    occupied = list((await session.execute(select(ExpertTask.id).where(
        ExpertTask.round_id == task.round_id,
        ExpertTask.status.in_([ExpertTaskStatus.INVITED, ExpertTaskStatus.IN_REVIEW, ExpertTaskStatus.SUBMITTED]),
    ))).scalars())
    if occupied != [task.id]:
        raise AppError("STATE_TRANSITION_DENIED", 409, "当前单专家轮次任务数量异常")
    rule = validate_rule_snapshot(round_.rule_snapshot)
    validate_for_submit(payload, rule)
    from app.modules.review.comment_checks import confirm_checks
    from app.modules.review.comment_similarity import checked_report
    report = await checked_report(session, user, task, round_, payload.model_dump())
    check_summary = confirm_checks(payload.model_dump(), rule, check_ack, user.id, report=report)
    existing = (
        await session.execute(
            select(ReviewResultVersion).where(ReviewResultVersion.task_id == task_id, ReviewResultVersion.is_current.is_(True))
        )
    ).scalar_one_or_none()
    version_no = (existing.version_no + 1) if existing else 1
    if existing:
        existing.is_current = False
    session.add(
        ReviewResultVersion(
            task_id=task_id,
            round_id=task.round_id,
            tenant_id=task.tenant_id,
            version_no=version_no,
            scores={d["key"]: getattr(payload, d["key"]) for d in rule["dimensions"]},
            total=total_score(payload, rule),
            comments=payload.model_dump(),
            check_summary=check_summary,
            is_current=True,
        )
    )
    # Keep the INSERT under the locked task's IN_REVIEW state; the policy closes
    # result writes as soon as this transaction marks the task SUBMITTED.
    await session.flush()
    task.status = ExpertTaskStatus.SUBMITTED
    from app.modules.result.service import maybe_close_round

    await maybe_close_round(session, task, user)
    await session.flush()
    return {"id": str(task.id), "status": task.status, "total": total_score(payload, rule)}
