"""Read-only current-work projection shared by cards and their drill-down lists."""
from sqlalchemy import and_, case, func, select

from app.core.exceptions import AppError
from app.modules.dispatch.matching import queue_view
from app.modules.dispatch.models import DispatchMatchingRule, ExpertTask, ReviewRound
from app.modules.result.models import ResultPublication, ResultSummary
from app.modules.review.models import ReviewCorrectionRequest
from app.modules.tenant.models import ReviewBatch
from app.modules.thesis.models import Thesis, ThesisVersion
from app.modules.user.models import StudentEligibility
from app.shared.enums import RoleCode, RoundStatus, ThesisStage
from app.shared.time_scope import apply_thesis_scope, utc_now
from app.modules.dispatch.deadlines import deadline_view

ACTIVE_TASKS = ('INVITED', 'IN_REVIEW', 'SUBMITTED')
FILTERS = ('ALL', 'WAITING', *ACTIVE_TASKS)


def validate_status_filter(value):
    if value not in FILTERS:
        raise AppError('VALIDATION_FAILED', 422, '未知任务状态筛选')
    return value


def current_round_sent(thesis):
    """The current material has a live round, including before the first invitation."""
    return select(ReviewRound.id).where(
        ReviewRound.thesis_id == thesis.id,
        ReviewRound.thesis_version_id == thesis.current_version_id,
        ReviewRound.status != RoundStatus.CANCELLED,
    ).exists()


def correctable_round(round_id):
    """Termination keeps submitted tasks and correction history, but ends pending work."""
    return (select(ReviewRound.id)
            .join(Thesis, Thesis.id == ReviewRound.thesis_id)
            .where(ReviewRound.id == round_id, ReviewRound.status != RoundStatus.CANCELLED,
                   ReviewRound.thesis_version_id == Thesis.current_version_id,
                   Thesis.stage.in_((ThesisStage.RESULT_PROCESSING, ThesisStage.COMPLETED)))
            .correlate_except(ReviewRound, Thesis).exists())


def school_correction_state(thesis_id):
    """School can see an actionable request, or just that publication is on hold."""
    awaiting = select(ReviewCorrectionRequest.id).where(
        ReviewCorrectionRequest.round_id == ResultSummary.round_id,
        ReviewCorrectionRequest.status == "AWAITING_SCHOOL",
    ).exists()
    return select(case(
        (awaiting, "AWAITING_SCHOOL"),
        (func.has_open_review_correction(ResultSummary.round_id), "IN_PROGRESS"),
    )).where(ResultSummary.thesis_id == thesis_id, correctable_round(ResultSummary.round_id)).scalar_subquery()


def _latest_publication(column):
    # Use the active edition, never an unpublished summary or revision.
    return select(column).join(ResultSummary, ResultSummary.id == ResultPublication.summary_id).where(
        ResultSummary.round_id == ReviewRound.id, Thesis.stage == 'COMPLETED'
    ).order_by(ResultPublication.publication_no.desc()).limit(1).correlate(ReviewRound, Thesis).scalar_subquery()


def can_assign(stage, round_status, occupied):
    return (stage in ('READY_FOR_DISPATCH', 'UNDER_REVIEW')
            and round_status in ('CREATED', 'ACTIVE') and not occupied)


async def operation_rows(session, user, *, time_scope='all', as_of=None, labels=False, scores=False):
    if user.role not in (RoleCode.SCHOOL_REVIEWER, RoleCode.PLATFORM_REVIEWER) or (
        user.role == RoleCode.SCHOOL_REVIEWER and user.tenant_id is None
    ) or (scores and user.role != RoleCode.SCHOOL_REVIEWER):
        raise AppError('ACCESS_DENIED', 403, '无权执行该操作')
    # One SELECT: all rows, tasks and (school only) latest publications share a
    # PostgreSQL statement snapshot even when concurrent commands commit.
    latest_round = select(ReviewRound.id).where(ReviewRound.thesis_id == Thesis.id).order_by(
        ReviewRound.round_no.desc()).limit(1).correlate(Thesis).scalar_subquery()
    query = select(Thesis.id, Thesis.stage, ReviewRound.id.label('round_id'),
                   ReviewRound.status.label('round_status'), ExpertTask.id.label('task_id'),
                   ExpertTask.status.label('task_status'), ExpertTask.expert_id, ExpertTask.invited_at,
                   ExpertTask.decided_at,ExpertTask.accept_due_at,ExpertTask.review_days,ExpertTask.original_review_due_at,
                   func.approved_extension_due(ExpertTask.id).label('extended_due')).outerjoin(
        ReviewRound, and_(ReviewRound.id == latest_round,
                          ReviewRound.thesis_version_id == Thesis.current_version_id,
                          ReviewRound.status != 'CANCELLED')).outerjoin(
        ExpertTask, ExpertTask.round_id == ReviewRound.id).where(
        Thesis.stage.in_(('READY_FOR_DISPATCH', 'UNDER_REVIEW', 'RESULT_PROCESSING', 'COMPLETED')))
    if user.role == RoleCode.SCHOOL_REVIEWER:
        query = query.where(Thesis.tenant_id == user.tenant_id)
    if labels:
        query = query.outerjoin(ThesisVersion, ThesisVersion.id == Thesis.current_version_id).outerjoin(
            StudentEligibility, and_(StudentEligibility.student_membership_id == Thesis.student_membership_id,
                                     StudentEligibility.review_batch_id == Thesis.review_batch_id)
        ).add_columns(Thesis.version.label('thesis_version'), ThesisVersion.title, ThesisVersion.discipline_code,
                      StudentEligibility.student_name)
        if user.role == RoleCode.PLATFORM_REVIEWER:
            query = query.outerjoin(
                DispatchMatchingRule, DispatchMatchingRule.discipline_code == ThesisVersion.discipline_code
            ).add_columns(ReviewRound.created_at.label('round_created_at'), DispatchMatchingRule)
        if user.role == RoleCode.SCHOOL_REVIEWER:
            query = query.join(ReviewBatch, and_(
                ReviewBatch.id == Thesis.review_batch_id, ReviewBatch.tenant_id == Thesis.tenant_id
            )).add_columns(ReviewBatch.id.label('batch_id'), ReviewBatch.name.label('batch_name'),
                           ReviewBatch.code.label('batch_code'),
                           school_correction_state(Thesis.id).label('correction_state'),
                           _latest_publication(ResultPublication.publication_no).label('publication_no'))
    if scores:
        score = _latest_publication(ResultPublication.snapshot['total'].as_integer())
        query = query.add_columns(score.label('published_score'))
    query = apply_thesis_scope(query, time_scope, as_of).order_by(
        Thesis.created_at.desc(), Thesis.id, ExpertTask.invited_at.asc(), ExpertTask.id)
    as_of=as_of or utc_now()
    papers = {}
    for row in (await session.execute(query)).mappings():
        key = str(row['id'])
        if key not in papers:
            papers[key] = {k: row[k] for k in ('stage', 'round_id', 'round_status')}
            papers[key].update(thesis_id=key, tasks=[])
            if labels:
                papers[key]['thesis_version'] = row['thesis_version']
                papers[key].update({k: row[k] or '' for k in ('title', 'discipline_code', 'student_name')})
                if user.role == RoleCode.PLATFORM_REVIEWER and row[DispatchMatchingRule]:
                    papers[key]['matching'] = queue_view(
                        row[DispatchMatchingRule], row['round_status'], row['round_created_at'], as_of)
                if user.role == RoleCode.SCHOOL_REVIEWER:
                    papers[key]['correction_state'] = row['correction_state']
                    papers[key]['publication_no'] = row['publication_no']
                    papers[key]['review_batch'] = {
                        'id': str(row['batch_id']), 'name': row['batch_name'], 'code': row['batch_code']
                    }
            if scores:
                papers[key]['published_score'] = row['published_score']
        if row['task_id'] is not None:
            timing={}
            if row['accept_due_at'] or row['review_days']:
                timing['deadline']=deadline_view(row['task_status'],row['invited_at'],row['decided_at'],row['accept_due_at'],
                                                 row['original_review_due_at'],row['extended_due'],as_of,
                                                 include_original=user.role != RoleCode.SCHOOL_REVIEWER)
            papers[key]['tasks'].append({**timing, 'id': str(row['task_id']), 'status': row['task_status'],
                                         'expert_id': str(row['expert_id'])})
    for paper in papers.values():
        occupied = [t for t in paper['tasks'] if t['status'] in ACTIVE_TASKS]
        paper['waiting'] = can_assign(paper['stage'], paper['round_status'], occupied)
        paper['needs_reassignment'] = paper['waiting'] and any(
            task['status'] in ('REJECTED', 'CANCELLED') for task in paper['tasks']
        )
    return list(papers.values())


def matches_filter(row, status):
    return status == 'ALL' or (row['waiting'] if status == 'WAITING' else any(
        task['status'] == status for task in row['tasks']))


def card_counts(rows):
    counts = dict(waiting_theses=0, invited_tasks=0, in_review_tasks=0, submitted_tasks=0, overdue_tasks=None)
    for row in rows:
        counts['waiting_theses'] += int(row['waiting'])
        for task in row['tasks']:
            key = {'INVITED': 'invited_tasks', 'IN_REVIEW': 'in_review_tasks', 'SUBMITTED': 'submitted_tasks'}.get(task['status'])
            clock=task.get('deadline',{})
            if (task['status']=='INVITED' and clock.get('accept_due_at')) or (task['status']=='IN_REVIEW' and clock.get('review_due_at')):
                counts['overdue_tasks']=(counts['overdue_tasks'] or 0)+int(clock['overdue'])
            if key:
                counts[key] += 1
    return counts
