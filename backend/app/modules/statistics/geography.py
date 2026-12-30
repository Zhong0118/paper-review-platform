"""Platform-only province totals with optional public school reference points."""
import csv
from collections import defaultdict
from functools import cache

from sqlalchemy import and_, func, literal, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.modules.auth.deps import CurrentUser
from app.modules.dispatch.models import ReviewRound
from app.modules.expert.models import Expert
from app.modules.expert.service import provinces
from app.modules.statistics.expert_stat_service import MINIMUM, current_assignments, unique_institutions
from app.modules.statistics.service import DISPATCHED_STAGES, current_dispatch
from app.modules.tenant.catalog_data import SOURCE_DIR
from app.modules.tenant.models import InstitutionCatalog, Tenant
from app.modules.thesis.models import Thesis
from app.shared.enums import RoleCode
from app.shared.time_scope import utc_now


@cache
def _known_provinces():
    # Only cache the bundled vocabulary. Active schools are read on every request.
    return frozenset(provinces())


@cache
def reference_points():
    # Local Wikidata snapshot, separate from the official institution list.
    points = {}
    with (SOURCE_DIR.parent / 'institution-points.csv').open(encoding='utf-8', newline='') as stream:
        for row in csv.DictReader(stream):
            key = row['code'], row['name'], row['province']
            lon, lat = float(row['longitude']), float(row['latitude'])
            if key in points or not (73 < lon < 136 and 18 < lat < 54):
                raise ValueError('invalid institution reference point')
            points[key] = dict(longitude=lon, latitude=lat)
    return points


def _distribution(rows, *, receiving: bool):
    groups = defaultdict(list)
    total = unmatched = 0
    for province, name, count, people, code in rows:
        count = int(count)
        total += count
        if province not in _known_provinces() or not name:
            unmatched += count
        else:
            groups[province].append((name, count, people, code))

    withheld = 0
    if receiving:
        # Each expert has exactly one current unit, so these counts are disjoint.
        sizes = {key: sum(row[2] for row in units) for key, units in groups.items()}
        hidden = {key for key, size in sizes.items() if size < MINIMUM}
        if hidden and len(hidden) < len(sizes) and sum(sizes[key] for key in hidden) < MINIMUM:
            hidden.add(min(sizes.keys() - hidden, key=lambda key: (sizes[key], key)))
        for key in hidden:
            withheld += sum(row[1] for row in groups.pop(key))

    regions = []
    for province, rows in groups.items():
        units = []
        if not receiving or all(people >= MINIMUM for _, _, people, _ in rows):
            # Resolve only after suppression. Do not send identifiers or hidden points.
            for name, count, _, code in sorted(rows, key=lambda row: (-row[1], row[0])):
                unit = dict(name=name, count=count)
                if point := reference_points().get((code, name, province)):
                    unit['point'] = point
                units.append(unit)
        regions.append(dict(province=province, count=sum(row[1] for row in rows),
                            unit_count=len(rows), units=units))
    regions.sort(key=lambda region: (-region['count'], region['province']))
    return dict(total=total, unmatched=unmatched, withheld=withheld, regions=regions)


async def geography(session: AsyncSession, user: CurrentUser,
                    start_date: str | None, end_date: str | None):
    if user.role != RoleCode.PLATFORM_REVIEWER:
        raise AppError('ACCESS_DENIED', 403, '无权执行该操作')
    school = InstitutionCatalog
    sending = (select(literal('sending'), school.province, func.btrim(school.name), func.count(), literal(0), school.code)
               .select_from(Thesis)
               .join(ReviewRound, current_dispatch(start_date, end_date))
               .join(Tenant, Tenant.id == Thesis.tenant_id)
               .outerjoin(school, and_(school.code == Tenant.institution_code, school.is_active.is_(True)))
               .where(Thesis.stage.in_(DISPATCHED_STAGES))
               .group_by(school.code, school.province, school.name))
    accepted = current_assignments(start_date, end_date)
    schools = unique_institutions()
    receiving = (select(literal('receiving'), schools.c.province, schools.c.name,
                        func.sum(accepted.c.tasks), func.count(), schools.c.code)
                 .select_from(accepted).join(Expert, Expert.id == accepted.c.expert_id)
                 .outerjoin(schools, schools.c.name == func.btrim(Expert.unit))
                 .group_by(schools.c.province, schools.c.name, schools.c.code))

    # Two independent aggregates from one database snapshot.
    as_of = utc_now()
    rows = {'sending': [], 'receiving': []}
    for side, *unit in await session.execute(sending.union_all(receiving)):
        rows[side].append(unit)
    return dict(as_of=as_of.isoformat(), start_date=start_date, end_date=end_date, minimum=MINIMUM,
                sending=_distribution(rows['sending'], receiving=False),
                receiving=_distribution(rows['receiving'], receiving=True))
