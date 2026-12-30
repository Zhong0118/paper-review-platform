import hashlib
import hmac
from uuid import UUID
from typing import Literal

from fastapi import APIRouter, Depends, Header, Request, UploadFile, File
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.response import ok
from app.db.session import get_session
from app.modules.audit import service as audit
from app.modules.auth.deps import CurrentUser, require_roles
from app.modules.expert import service, import_service, profile_service
from app.modules.expert.models import Expert
from app.modules.expert.schema import CreateExpertInput, UpdateExpertInput, ImportApplyInput, QualificationInput, ServiceStatusInput, ConflictsInput, ProfileChangeInput
from app.modules.tenant.models import Tenant, DisciplineCatalog
from app.shared.enums import RoleCode

router = APIRouter(prefix='/api/v1/platform-review', tags=['expert-management'])
platform = require_roles(RoleCode.PLATFORM_REVIEWER)
profile_router = APIRouter(prefix='/api/v1/expert/profile', tags=['expert-profile'])
expert = require_roles(RoleCode.EXPERT)


@profile_router.get('')
async def my_profile(request: Request, actor: CurrentUser = Depends(expert), session: AsyncSession = Depends(get_session)):
    return ok(await profile_service.profile(session, actor), request_id=getattr(request.state, 'request_id', None))


@profile_router.post('/changes', status_code=201)
async def propose_profile(body: ProfileChangeInput, request: Request,
                          actor: CurrentUser = Depends(expert), session: AsyncSession = Depends(get_session),
                          key: str = Header(alias='Idempotency-Key', min_length=1, max_length=128, pattern=r'.*\S.*')):
    request_id = getattr(request.state, 'request_id', None)
    payload = body.model_dump()
    data = await audit.replay(session, actor, key, 'expert-profile-submit', payload)
    if data is None:
        data = await profile_service.propose(session, actor, body, request_id)
        await audit.remember(session, actor, key, 'expert-profile-submit', payload, data, 201)
        await session.commit()
    return ok(data, request_id=request_id)


@router.post('/expert-profile-changes/{change_id}:review')
async def review_profile(change_id: UUID, body: QualificationInput, request: Request,
                         actor: CurrentUser = Depends(platform), session: AsyncSession = Depends(get_session),
                         key: str = Header(alias='Idempotency-Key', min_length=1, max_length=128, pattern=r'.*\S.*')):
    request_id = getattr(request.state, 'request_id', None)
    route = f'expert-profile-review:{change_id}'
    payload = body.model_dump()
    data = await audit.replay(session, actor, key, route, payload)
    if data is None:
        data = await profile_service.review(session, actor, change_id, body, request_id)
        await audit.remember(session, actor, key, route, payload, data)
        await session.commit()
    return ok(data, request_id=request_id)


@router.get('/experts')
async def experts(request: Request, actor: CurrentUser = Depends(platform), session: AsyncSession = Depends(get_session),
                  province_name: str | None = None, title: str | None = None, discipline_code: str | None = None,
                  doctoral_supervisor: Literal['true','false','unknown'] | None = None,
                  masters_supervisor: Literal['true','false','unknown'] | None = None,
                  research_direction: str | None = None, keyword: str | None = None,
                  secondary_discipline: str | None = None,
                  profile_status: Literal['missing', 'unchecked', 'stale', 'pending'] | None = None):
    return ok(await service.views(session,province_name=province_name,title=title,discipline_code=discipline_code,
        doctoral_supervisor=doctoral_supervisor,masters_supervisor=masters_supervisor,
        research_direction=research_direction,keyword=keyword,secondary_discipline=secondary_discipline,
        profile_status=profile_status), request_id=getattr(request.state,'request_id',None))


@router.get('/expert-options')
async def options(request: Request, actor: CurrentUser = Depends(platform), session: AsyncSession = Depends(get_session)):
    schools=(await session.execute(select(Tenant.id,Tenant.name,Tenant.code,Tenant.status)
                                   .order_by(Tenant.name,Tenant.code))).all()
    disciplines=(await session.execute(select(DisciplineCatalog.code,DisciplineCatalog.name)
                                       .where(DisciplineCatalog.is_active.is_(True)).order_by(DisciplineCatalog.code))).all()
    titles=(await session.scalars(select(Expert.title).where(Expert.title!='').distinct().order_by(Expert.title))).all()
    return ok({'provinces':service.provinces(),'titles':titles,'schools':[{'id':str(i),'name':n,'code':c,'status':s} for i,n,c,s in schools],
               'disciplines':[{'code':c,'name':n} for c,n in disciplines]},request_id=getattr(request.state,'request_id',None))


@router.post('/experts',status_code=201)
async def create_expert(body: CreateExpertInput, request: Request,
                        actor: CurrentUser = Depends(platform), session: AsyncSession = Depends(get_session),
                        key: str = Header(alias='Idempotency-Key',min_length=1,max_length=128,pattern=r'.*\S.*')):
    payload=body.model_dump()
    if not payload['secondary_disciplines']:
        # A retry from an older client must retain its original idempotency signature.
        payload.pop('secondary_disciplines')
    payload['initial_password']=hmac.new(get_settings().jwt_secret.encode(),body.initial_password.encode(),hashlib.sha256).hexdigest()
    cached=await audit.replay(session,actor,key,'expert-create',payload)
    if cached is not None: return ok(cached,request_id=getattr(request.state,'request_id',None))
    data=await service.create(session,actor,body,getattr(request.state,'request_id',None))
    await audit.remember(session,actor,key,'expert-create',payload,data,201)
    await session.commit()
    return ok(data,request_id=getattr(request.state,'request_id',None))


async def change(expert_id,body,action,request,actor,session):
    data=await service.change(session,actor,expert_id,body,action,getattr(request.state,'request_id',None))
    await session.commit()
    return ok(data,request_id=getattr(request.state,'request_id',None))


@router.patch('/experts/{expert_id}')
async def update(expert_id: UUID,body: UpdateExpertInput,request: Request,
                 actor: CurrentUser=Depends(platform),session: AsyncSession=Depends(get_session)):
    return await change(expert_id,body,'profile',request,actor,session)


@router.post('/experts/{expert_id}:review-qualification')
async def qualification(expert_id: UUID,body: QualificationInput,request: Request,
                        actor: CurrentUser=Depends(platform),session: AsyncSession=Depends(get_session)):
    return await change(expert_id,body,'qualification',request,actor,session)


@router.post('/experts/{expert_id}:set-service-status')
async def status(expert_id: UUID,body: ServiceStatusInput,request: Request,
                 actor: CurrentUser=Depends(platform),session: AsyncSession=Depends(get_session)):
    return await change(expert_id,body,'status',request,actor,session)


@router.put('/experts/{expert_id}/conflicts')
async def conflicts(expert_id: UUID,body: ConflictsInput,request: Request,
                    actor: CurrentUser=Depends(platform),session: AsyncSession=Depends(get_session)):
    return await change(expert_id,body,'conflicts',request,actor,session)


@router.get('/experts/import-template')
async def import_template(actor: CurrentUser=Depends(platform)):
    from fastapi.responses import Response
    return Response(('\ufeff'+','.join(import_service.COLUMNS)+'\r\n').encode('utf-8'),media_type='text/csv',
                    headers={'Content-Disposition':'attachment; filename="expert-profile-template.csv"'})


@router.post('/experts/import:preview')
async def preview_import(request: Request,file: UploadFile=File(...),
                         actor: CurrentUser=Depends(platform),session: AsyncSession=Depends(get_session)):
    try:
        raw=await file.read(import_service.MAX_BYTES+1)
        data=await import_service.preview(session,actor,raw)
        await session.commit()
        return ok(data,request_id=getattr(request.state,'request_id',None))
    finally:
        await file.close()


@router.post('/experts/import:apply')
async def apply_import(body: ImportApplyInput,request: Request,
                       actor: CurrentUser=Depends(platform),session: AsyncSession=Depends(get_session),
                       key: str=Header(alias='Idempotency-Key',min_length=1,max_length=128,pattern=r'.*\S.*')):
    payload=body.model_dump(mode='json')
    cached=await audit.replay(session,actor,key,'expert-import',payload)
    if cached is not None: return ok(cached,request_id=getattr(request.state,'request_id',None))
    data=await import_service.apply(session,actor,body.preview_id,getattr(request.state,'request_id',None))
    await audit.remember(session,actor,key,'expert-import',payload,data)
    await session.commit()
    return ok(data,request_id=getattr(request.state,'request_id',None))
