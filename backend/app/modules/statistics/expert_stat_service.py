"""Independent platform-only distributions of experts who accepted current reviews."""
from collections import Counter

from sqlalchemy import and_, case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.modules.auth.deps import CurrentUser
from app.modules.dispatch.models import ExpertTask, ReviewRound
from app.modules.expert.models import Expert
from app.modules.statistics.service import current_dispatch
from app.modules.tenant.models import InstitutionCatalog
from app.modules.thesis.models import Thesis
from app.shared.enums import RoleCode, ThesisStage
from app.shared.time_scope import utc_now

MINIMUM = 3
TITLES = ('教授', '副教授', '讲师', '研究员', '副研究员', '助理研究员', '正高级工程师', '高级工程师', '工程师')


def _distribution(counts: Counter) -> list[dict]:
    visible = sorted(((label, n) for label, n in counts.items() if n >= MINIMUM),
                     key=lambda pair: (-pair[1], pair[0]))
    merged = sum(n for n in counts.values() if n < MINIMUM)
    if merged:
        # If the remainder is too small, totals would reveal it by subtraction.
        if merged < MINIMUM:
            if not visible:
                return []
            merged += visible.pop()[1]
        visible.append(('小样本合并', merged))
    return [{'label': label, 'count': count} for label, count in visible]


def current_assignments(start_date, end_date):
    return (select(ExpertTask.expert_id, func.count().label('tasks'))
            .select_from(Thesis)
            .join(ReviewRound, current_dispatch(start_date, end_date))
            .join(ExpertTask, ExpertTask.round_id == ReviewRound.id)
            .where(Thesis.stage.in_((ThesisStage.UNDER_REVIEW, ThesisStage.RESULT_PROCESSING, ThesisStage.COMPLETED)),
                   ExpertTask.status.in_(('IN_REVIEW', 'SUBMITTED')))
            .group_by(ExpertTask.expert_id).subquery())


def unique_institutions():
    name = func.btrim(InstitutionCatalog.name)
    regular = InstitutionCatalog.kind == 'REGULAR'
    category = case(
        (and_(regular, InstitutionCatalog.level == '本科'), '普通本科'),
        (and_(regular, InstitutionCatalog.level == '专科'), '普通专科'),
        (InstitutionCatalog.kind == 'ADULT', '成人高校'),
        else_='未匹配',
    )
    # Do not infer from unit text or multiply people by joining duplicate names.
    return (select(name.label('name'), func.min(category).label('category'),
                   func.min(InstitutionCatalog.code).label('code'),
                   func.min(InstitutionCatalog.province).label('province'))
            .where(InstitutionCatalog.is_active.is_(True), name != '')
            .group_by(name).having(func.count() == 1).subquery())


async def expert_statistics(session: AsyncSession, user: CurrentUser,
                            start_date: str | None, end_date: str | None):
    if user.role != RoleCode.PLATFORM_REVIEWER:
        raise AppError('ACCESS_DENIED', 403, '无权执行该操作')
    accepted = current_assignments(start_date, end_date)
    schools = unique_institutions()
    title = func.btrim(Expert.title)
    safe_title = case((title == '', '未填写'), (title.in_(TITLES), title), else_='其他职称')
    doctoral, masters = Expert.doctoral_supervisor, Expert.masters_supervisor
    supervisor = case(
        (doctoral.is_(None) | masters.is_(None), '资料不全'),
        (and_(doctoral, masters), '博导兼硕导'),
        (doctoral, '仅博导'), (masters, '仅硕导'), else_='非导师',
    )
    categories = safe_title, supervisor, func.coalesce(schools.c.category, '未匹配')
    query = (select(*categories, func.count(), func.sum(accepted.c.tasks))
             .select_from(accepted).join(Expert, Expert.id == accepted.c.expert_id)
             .outerjoin(schools, schools.c.name == func.btrim(Expert.unit))
             .group_by(*categories))
    as_of = utc_now()
    experts = tasks = 0
    titles, supervisors, institutions = Counter(), Counter(), Counter()
    for title_label, level, kind, people, work in await session.execute(query):
        experts += people
        tasks += int(work)
        titles[title_label] += people
        supervisors[level] += people
        institutions[kind] += people
    return dict(as_of=as_of.isoformat(), start_date=start_date, end_date=end_date,
                experts=experts, tasks=tasks, minimum=MINIMUM, suppressed=experts < MINIMUM,
                titles=_distribution(titles), supervisors=_distribution(supervisors),
                institutions=_distribution(institutions))
