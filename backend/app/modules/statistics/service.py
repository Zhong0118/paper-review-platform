"""School progress and published outcomes by dispatch date."""
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import and_, case, func, select, true
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.modules.auth.deps import CurrentUser
from app.modules.dispatch.models import ExpertTask, ReviewRound
from app.modules.dispatch.projection import ACTIVE_TASKS
from app.modules.result.models import ResultPublication, ResultSummary
from app.modules.review.rules import pilot_rule_snapshot
from app.modules.tenant.models import Organization, ReviewBatch
from app.modules.thesis.models import Thesis
from app.modules.user.models import TenantUserMembership
from app.shared.enums import RoleCode, RoundStatus, ThesisStage
from app.shared.time_scope import utc_now


SCORE_BANDS = ((0, 59), (60, 69), (70, 79), (80, 89), (90, 100))
DISPATCHED_STAGES = (ThesisStage.READY_FOR_DISPATCH, ThesisStage.UNDER_REVIEW,
                     ThesisStage.RESULT_PROCESSING, ThesisStage.COMPLETED)


def _score(value):
    # Guard the cast inside CASE. Missing, fractional or non-numeric JSON must
    # neither count as zero nor prevent other publications from being read.
    valid = and_(func.jsonb_typeof(value) == 'number', value.astext.regexp_match(r'^([0-9]{1,2}|100)$'))
    return case((valid, value.as_integer()))


def _publication_scores(snapshot, rule):
    item = snapshot['items'][0]
    single = and_(snapshot['rule_snapshot'] == rule, func.jsonb_typeof(snapshot['items']) == 'array',
                  snapshot['items'][1].is_(None))
    return [
        _score(snapshot['total']).label('total'),
        single.label('known_rule'),
        _score(item['total']).label('item_total'),
        *(_score(item['scores'][d['key']]).label(d['key']) for d in rule['dimensions']),
    ]


def _score_aggregates(edition, dimensions):
    # SQL addition propagates NULL: one missing score excludes the whole set
    # of dimensions without losing an independently valid published total.
    scores = [edition[d['key']] for d in dimensions]
    total = edition.total
    complete = and_(edition.known_rule, edition.item_total == total, sum(scores) == total,
                    *(edition[d['key']] <= d['max_score'] for d in dimensions))
    return {
        'scored': func.count(total), 'score_sum': func.sum(total),
        **{f'band_{lo}': func.count().filter(total.between(lo, hi)) for lo, hi in SCORE_BANDS},
        'complete': func.count().filter(complete),
        **{d['key']: func.sum(edition[d['key']]).filter(complete) for d in dimensions},
    }


def _dispatch_period(start_date: str | None, end_date: str | None):
    if start_date is None and end_date is None:
        return None
    try:
        start, end = date.fromisoformat(start_date or ''), date.fromisoformat(end_date or '')
        if start.isoformat() != start_date or end.isoformat() != end_date or start > end:
            raise ValueError
        local = ZoneInfo('Asia/Shanghai')
        return (datetime.combine(start, time.min, local).astimezone(timezone.utc),
                datetime.combine(end + timedelta(days=1), time.min, local).astimezone(timezone.utc))
    except (ValueError, OverflowError):
        raise AppError('VALIDATION_FAILED', 422, '请填写有效的送出起止日期，格式为 YYYY-MM-DD，起日不能晚于止日')


def current_dispatch(start_date: str | None, end_date: str | None):
    """Join the same effective round for school results and platform participation."""
    period = _dispatch_period(start_date, end_date)
    # Pick the current round before the date filter so old dispatches cannot reappear.
    latest_round = (select(ReviewRound.id).where(ReviewRound.thesis_id == Thesis.id)
                    .order_by(ReviewRound.round_no.desc()).limit(1).correlate(Thesis).scalar_subquery())
    current = and_(ReviewRound.id == latest_round, ReviewRound.tenant_id == Thesis.tenant_id,
                   ReviewRound.thesis_version_id == Thesis.current_version_id,
                   ReviewRound.status != RoundStatus.CANCELLED)
    if period:
        return and_(current, ReviewRound.created_at >= period[0], ReviewRound.created_at < period[1])
    return current


async def review_statistics(session: AsyncSession, user: CurrentUser,
                            start_date: str | None, end_date: str | None):
    if user.role != RoleCode.SCHOOL_REVIEWER or user.tenant_id is None:
        raise AppError('ACCESS_DENIED', 403, '无权执行该操作')

    # Rejected and replaced invitations are history. Count each paper once.
    tasks = (select(ExpertTask.round_id, case(
        (func.bool_or(ExpertTask.status == 'SUBMITTED'), 'SUBMITTED'),
        (func.bool_or(ExpertTask.status == 'IN_REVIEW'), 'IN_REVIEW'),
        else_='INVITED',
    ).label('status')).where(ExpertTask.tenant_id == user.tenant_id, ExpertTask.status.in_(ACTIVE_TASKS))
             .group_by(ExpertTask.round_id).subquery())
    # A legacy publication without a known outcome still contributes to published.
    rule = pilot_rule_snapshot()
    edition = (select(ResultPublication.publication_no,
                      ResultPublication.snapshot['outcome']['code'].astext.label('outcome'),
                      *_publication_scores(ResultPublication.snapshot, rule))
               .where(ResultPublication.summary_id == ResultSummary.id)
               .order_by(ResultPublication.publication_no.desc()).limit(1)
               .correlate(ResultSummary).lateral())
    metrics = _score_aggregates(edition.c, rule['dimensions'])
    dimensions = (
        ReviewBatch.id.label('batch_id'), ReviewBatch.code.label('batch_code'), ReviewBatch.name.label('batch_name'),
        Organization.id.label('college_id'), Organization.name.label('college_name'),
        ReviewRound.discipline_code, ReviewRound.discipline_name,
    )
    query = (select(
        *dimensions, func.count().label('sent'),
        func.count().filter(tasks.c.status.is_(None)).label('waiting'),
        func.count().filter(tasks.c.status == 'INVITED').label('invited'),
        func.count().filter(tasks.c.status == 'IN_REVIEW').label('in_review'),
        func.count().filter(tasks.c.status == 'SUBMITTED').label('submitted'),
        func.count(edition.c.publication_no).label('published'),
        func.count().filter(edition.c.outcome == 'PASS').label('passed'),
        func.count().filter(edition.c.outcome == 'REVISION_REQUIRED').label('revision_required'),
        func.count().filter(edition.c.outcome == 'FAIL').label('failed'),
        *(value.label(key) for key, value in metrics.items()),
    ).select_from(Thesis)
        .join(ReviewRound, current_dispatch(start_date, end_date))
        .join(ReviewBatch, and_(ReviewBatch.id == Thesis.review_batch_id, ReviewBatch.tenant_id == Thesis.tenant_id))
        .outerjoin(TenantUserMembership, and_(TenantUserMembership.id == Thesis.student_membership_id,
                                              TenantUserMembership.tenant_id == Thesis.tenant_id,
                                              TenantUserMembership.membership_type == 'STUDENT'))
        .outerjoin(Organization, and_(Organization.id == TenantUserMembership.organization_id,
                                     Organization.tenant_id == Thesis.tenant_id, Organization.org_type == 'COLLEGE'))
        .outerjoin(tasks, tasks.c.round_id == ReviewRound.id)
        .outerjoin(ResultSummary, and_(ResultSummary.round_id == ReviewRound.id,
                                       ResultSummary.tenant_id == Thesis.tenant_id, Thesis.stage == ThesisStage.COMPLETED))
        .outerjoin(edition, true())
        .where(Thesis.tenant_id == user.tenant_id, Thesis.stage.in_(DISPATCHED_STAGES))
        .group_by(*dimensions)
        .order_by(ReviewBatch.code, Organization.name, Organization.id, ReviewRound.discipline_code))
    as_of = utc_now()
    # Share the same query snapshot, but expose scores only at batch level.
    rows = []
    batches = defaultdict(Counter)
    for record in (await session.execute(query)).mappings():
        row = dict(record)
        scores = {key: row.pop(key) or 0 for key in metrics}
        if row['published']:
            batches[row['batch_id']].update(scores)
        rows.append(row)
    analysis = [
        dict(batch_id=batch_id, scored=counts['scored'], score_sum=counts['score_sum'],
             bands=[dict(min=lo, max=hi, count=counts[f'band_{lo}']) for lo, hi in SCORE_BANDS],
             complete=counts['complete'],
             dimensions=[dict(d, score_sum=counts[d['key']]) for d in rule['dimensions']])
        for batch_id, counts in batches.items()
    ]
    return dict(as_of=as_of.isoformat(), start_date=start_date, end_date=end_date, rows=rows, analysis=analysis)
