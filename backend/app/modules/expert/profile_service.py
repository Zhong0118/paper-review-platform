"""Expert proposals are private. Dispatch continues to use the approved expert row."""
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.modules.audit import service as audit
from app.modules.auth.deps import CurrentUser
from app.modules.expert import service
from app.modules.expert.models import Expert, ExpertProfileChange
from app.modules.expert.schema import MatchingFields, ProfileChangeInput, QualificationInput
from app.modules.tenant.models import DisciplineCatalog


def matching_fields(expert: Expert) -> dict:
    return {key: getattr(expert, key) for key in MatchingFields.model_fields}


async def mine(session: AsyncSession, actor: CurrentUser):
    # Read the approved tags and decision from the same snapshot.
    row = (await session.execute(select(Expert, ExpertProfileChange)
        .outerjoin(ExpertProfileChange, ExpertProfileChange.expert_id == Expert.id)
        .where(Expert.user_id == actor.id)
        .order_by((ExpertProfileChange.status == 'PENDING').desc(), ExpertProfileChange.created_at.desc())
        .limit(1))).one_or_none()
    if row is None:
        raise AppError('RESOURCE_NOT_FOUND', 404, '资源不存在或不可见')
    return row


async def profile(session: AsyncSession, actor: CurrentUser) -> dict:
    expert, latest = await mine(session, actor)
    disciplines = await session.execute(select(DisciplineCatalog.code, DisciplineCatalog.name)
        .where(DisciplineCatalog.is_active.is_(True)).order_by(DisciplineCatalog.code))
    return {
        'unit': expert.unit, 'title': expert.title, 'qualification_status': expert.qualification_status,
        'service_status': expert.service_status, 'version': expert.version, 'current': matching_fields(expert),
        'disciplines': [{'code': code, 'name': name} for code, name in disciplines],
        'latest_change': {
            'id': str(latest.id), 'base_version': latest.base_version, 'proposed': latest.proposed,
            'status': latest.status, 'reason': latest.reason, 'created_at': latest.created_at.isoformat(),
        } if latest else None,
    }


async def validate_fields(session: AsyncSession, fields: dict):
    await service.validate_codes(session, fields['discipline_codes'])
    if not service.linked_disciplines(fields['secondary_disciplines'], fields['discipline_codes']):
        raise AppError('VALIDATION_FAILED', 422, service.SECONDARY_CONFLICT)


async def propose(session: AsyncSession, actor: CurrentUser, body: ProfileChangeInput, request_id: str | None):
    expert, _ = await mine(session, actor)
    if body.version != expert.version:
        raise AppError('VERSION_CONFLICT', 409, '资料已更新，请重新加载后核对')
    proposed = body.model_dump(exclude={'version'})
    await validate_fields(session, proposed)
    changed = [key for key, value in proposed.items() if getattr(expert, key) != value]
    if not changed:
        raise AppError('VALIDATION_FAILED', 422, '资料没有变化，无需提交')
    change_id = await session.scalar(insert(ExpertProfileChange)
        .values(expert_id=expert.id, base_version=expert.version, proposed=proposed, status='PENDING')
        .on_conflict_do_nothing().returning(ExpertProfileChange.id))
    if not change_id:
        raise AppError('RESOURCE_CONFLICT', 409, '已有待审核的资料申请，请刷新查看')
    await audit.record(session, user=actor, action='expert.profile.submit', object_type='expert_profile_change',
                       object_id=str(change_id), request_id=request_id,
                       detail={'expert_id': str(expert.id), 'base_version': expert.version, 'changed_fields': changed})
    return {'id': str(change_id), 'status': 'PENDING'}


async def review(session: AsyncSession, actor: CurrentUser, change_id: UUID,
                 body: QualificationInput, request_id: str | None):
    change = await session.get(ExpertProfileChange, change_id)
    if change is None:
        raise AppError('RESOURCE_NOT_FOUND', 404, '资源不存在或不可见')
    expert = await session.scalar(select(Expert).where(Expert.id == change.expert_id).with_for_update())
    if expert is None or expert.user_id == actor.id:
        raise AppError('RESOURCE_NOT_FOUND', 404, '资源不存在或不可见')
    if expert.version != body.version or (body.status == 'APPROVED' and expert.version != change.base_version):
        raise AppError('VERSION_CONFLICT', 409, '生效资料已变更，请刷新后退回申请，由专家重新核对')
    decided = await session.scalar(update(ExpertProfileChange)
        .where(ExpertProfileChange.id == change_id, ExpertProfileChange.status == 'PENDING')
        .values(status=body.status, reviewed_by=actor.id, reason=body.reason)
        .returning(ExpertProfileChange.id))
    if not decided:
        raise AppError('VERSION_CONFLICT', 409, '申请已处理，请刷新')
    if body.status == 'APPROVED':
        # Recheck the allowed fields and the live catalog, including disabled disciplines.
        try:
            fields = MatchingFields.model_validate(change.proposed).model_dump()
        except ValidationError:
            raise AppError('VALIDATION_FAILED', 422, '申请内容无效，请退回重新填写') from None
        await validate_fields(session, fields)
        for key, value in fields.items():
            setattr(expert, key, value)
        expert.version += 1
    await audit.record(session, user=actor, action='expert.profile.review', object_type='expert_profile_change',
                       object_id=str(change.id), request_id=request_id,
                       detail={'expert_id': str(expert.id), 'status': body.status, 'version': expert.version})
    return {'id': str(change.id), 'status': body.status}
