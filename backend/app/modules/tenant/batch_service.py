from sqlalchemy import literal, select, union_all

from app.modules.dispatch.models import ReviewRound
from app.modules.dispatch.projection import correctable_round, current_round_sent
from app.modules.result.objection_models import Objection
from app.modules.result.objection_service import OPEN_STATUSES
from app.modules.review.models import ReviewCorrectionRequest
from app.modules.tenant.service import get_batch
from app.modules.thesis.models import Thesis, ThesisVersion
from app.modules.user.models import StudentEligibility, TenantUserMembership, User
from app.shared.enums import ThesisStage


async def closeout(session, tenant_id, batch_id):
    await get_batch(session, tenant_id, batch_id)
    def items(kind, object_id, status):
        sent = ((Thesis.stage == ThesisStage.READY_FOR_DISPATCH) & current_round_sent(Thesis)
                if kind == "unpublished" else literal(False))
        return (select(sent.label("dispatch_confirmed"), literal(kind).label("kind"), object_id.label("id"),
                       Thesis.id.label("thesis_id"), ThesisVersion.title.label("title"), status.label("status"))
                .select_from(Thesis).outerjoin(ThesisVersion, ThesisVersion.id == Thesis.current_version_id)
                .where(Thesis.review_batch_id == batch_id, Thesis.tenant_id == tenant_id, Thesis.draft_abandoned_at.is_(None)))

    work = union_all(
        items("unpublished", Thesis.id, Thesis.stage).where(
            Thesis.stage.not_in([ThesisStage.COMPLETED, ThesisStage.TERMINATED])),
        items("objections", Objection.id, Objection.status).join(Objection, Objection.thesis_id == Thesis.id)
        .where(Objection.status.in_(OPEN_STATUSES)),
        items("corrections", ReviewCorrectionRequest.id, ReviewCorrectionRequest.status)
        .join(ReviewRound, ReviewRound.thesis_id == Thesis.id)
        .join(ReviewCorrectionRequest, ReviewCorrectionRequest.round_id == ReviewRound.id)
        .where(ReviewCorrectionRequest.status == "AWAITING_SCHOOL",
               correctable_round(ReviewCorrectionRequest.round_id)),
    ).subquery()
    groups = {"unpublished": [], "objections": [], "corrections": []}
    for row in (await session.execute(select(work).order_by(work.c.title, work.c.id))).mappings():
        groups[row["kind"]].append({"id": str(row["id"]), "thesis_id": str(row["thesis_id"]),
                                    "title": row["title"], "status": row["status"],
                                    "dispatch_confirmed": row["dispatch_confirmed"]})
    # A discarded draft stops counting. A submitted or terminated paper still has a record.
    started = select(Thesis.id).where(
        Thesis.tenant_id == tenant_id, Thesis.review_batch_id == batch_id,
        Thesis.student_membership_id == StudentEligibility.student_membership_id,
        Thesis.draft_abandoned_at.is_(None),
    ).exists()
    missing = (
        select(StudentEligibility.student_name, StudentEligibility.student_no, StudentEligibility.supervisor_name)
        .join(TenantUserMembership, TenantUserMembership.id == StudentEligibility.student_membership_id)
        .join(User, User.id == TenantUserMembership.user_id)
        .where(StudentEligibility.tenant_id == tenant_id, StudentEligibility.review_batch_id == batch_id,
               StudentEligibility.status == "ELIGIBLE", TenantUserMembership.tenant_id == tenant_id,
               TenantUserMembership.is_active, User.status == "ACTIVE", ~started)
        .order_by(StudentEligibility.student_no)
    )
    groups["not_started"] = [dict(row) for row in (await session.execute(missing)).mappings()]
    return groups
