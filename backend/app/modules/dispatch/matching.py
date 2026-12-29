"""Shared discipline rules for queue visibility, candidate ranking and invitations."""
from datetime import datetime, timedelta

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.modules.audit import service as audit
from app.modules.auth.deps import CurrentUser
from app.modules.dispatch.candidate_ranking import rank_candidate
from app.modules.dispatch.models import DispatchMatchingRule, ReviewRound
from app.modules.expert.models import Expert
from app.modules.tenant.models import DisciplineCatalog
from app.modules.thesis.models import ThesisVersion
from app.shared.enums import RoleCode, RoundStatus
from app.shared import time_scope


class RuleWrite(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    discipline_code: str = Field(min_length=1, max_length=32)
    expected_version: int = Field(ge=0)
    wait_minutes: int = Field(ge=0, le=10080)
    require_match: bool


def _settings(rule: DispatchMatchingRule | None) -> dict:
    return dict(version=rule.version if rule else 0,
                wait_minutes=rule.wait_minutes if rule else 0,
                require_match=rule.require_match if rule else False)


def _catalog():
    # Keep an existing rule editable for papers still using a retired code.
    return select(DisciplineCatalog, DispatchMatchingRule).outerjoin(
        DispatchMatchingRule, DispatchMatchingRule.discipline_code == DisciplineCatalog.code
    ).where(DisciplineCatalog.tenant_id.is_(None), or_(
        DisciplineCatalog.is_active.is_(True), DispatchMatchingRule.version.is_not(None)))


def _view(discipline: DisciplineCatalog, rule: DispatchMatchingRule | None) -> dict:
    return dict(discipline_code=discipline.code, discipline_name=discipline.name, **_settings(rule))


async def list_rules(session: AsyncSession, user: CurrentUser) -> list[dict]:
    if user.role != RoleCode.PLATFORM_REVIEWER:
        raise AppError('ACCESS_DENIED', 403, '无权查看匹配规则')
    rows = await session.execute(_catalog().order_by(DisciplineCatalog.code))
    return [_view(discipline, rule) for discipline, rule in rows]


async def _lock(session: AsyncSession, code: str, *, edit: bool):
    # Row locks cannot cover the first rule creation. Concurrent invitations may share the lock.
    lock = func.pg_advisory_xact_lock if edit else func.pg_advisory_xact_lock_shared
    await session.execute(select(lock(func.hashtext('dispatch_matching_rules'), func.hashtext(code))))


def _check_version(rule: DispatchMatchingRule | None, expected: int | None):
    if (rule.version if rule else 0) != (expected or 0):
        raise AppError('VERSION_CONFLICT', 409, '学科匹配规则已变更，请刷新后重新核对')


async def save_rule(session: AsyncSession, user: CurrentUser, body: RuleWrite, request_id: str | None) -> dict:
    if user.role != RoleCode.PLATFORM_REVIEWER:
        raise AppError('ACCESS_DENIED', 403, '无权设置匹配规则')
    await _lock(session, body.discipline_code, edit=True)
    query = _catalog().where(DisciplineCatalog.code == body.discipline_code).execution_options(populate_existing=True)
    row = (await session.execute(query)).one_or_none()
    if row is None:
        raise AppError('VALIDATION_FAILED', 422, '请选择有效学科')
    discipline, rule = row
    _check_version(rule, body.expected_version)
    previous = _settings(rule)
    if previous['wait_minutes'] == body.wait_minutes and previous['require_match'] == body.require_match:
        return _view(discipline, rule)
    if rule is None:
        rule = DispatchMatchingRule(discipline_code=discipline.code)
        session.add(rule)
    rule.version = previous['version'] + 1
    rule.wait_minutes = body.wait_minutes
    rule.require_match = body.require_match
    await session.flush()
    await audit.record(session, user=user, action='update_dispatch_rule', object_type='dispatch_matching_rule',
                       object_id=discipline.code, request_id=request_id,
                       detail={'before': previous, 'after': _settings(rule)})
    return _view(discipline, rule)


def _ready_at(rule: DispatchMatchingRule, status: str | None, created_at: datetime | None) -> datetime | None:
    if created_at and status == RoundStatus.CREATED and rule.wait_minutes:
        return created_at + timedelta(minutes=rule.wait_minutes)
    return None


def queue_view(rule: DispatchMatchingRule, status: str | None, created_at: datetime | None, now: datetime) -> dict:
    ready = _ready_at(rule, status, created_at)
    return dict(**_settings(rule), ready_at=ready.isoformat() if ready else None, waiting=bool(ready and now < ready))


def rank(version: ThesisVersion | None, expert: Expert) -> dict:
    metadata = {field: getattr(version, field) for field in (
        'title', 'abstract', 'keywords', 'discipline_code', 'pdf_keyword_hashes'
    )} if version else {}
    return rank_candidate(metadata, {'research_directions': expert.research_directions, 'keywords': expert.keywords,
                                     'secondary_disciplines': expert.secondary_disciplines})


def restrictions(rule: DispatchMatchingRule, round_: ReviewRound, score: int, now: datetime) -> list[str]:
    reasons = []
    ready = _ready_at(rule, round_.status, round_.created_at)
    if ready and now < ready:
        reasons.append('尚在推送等待期')
    if rule.require_match and score == 0:
        reasons.append('未命中研究方向或关键词')
    return reasons


async def check_invitation(session: AsyncSession, version: ThesisVersion, expert: Expert, round_: ReviewRound,
                           expected: int | None):
    await _lock(session, version.discipline_code, edit=False)
    rule = await session.get(DispatchMatchingRule, version.discipline_code, populate_existing=True)
    _check_version(rule, expected)
    if rule:
        reasons = restrictions(rule, round_, rank(version, expert)['match_score'], time_scope.utc_now())
        if reasons:
            raise AppError('STATE_TRANSITION_DENIED', 409, '、'.join(reasons))
