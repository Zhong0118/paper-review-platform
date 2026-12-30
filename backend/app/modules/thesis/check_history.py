"""Student-only access to the archived checks of one thesis."""
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.core.response import ok
from app.db.session import get_session
from app.modules.audit.service import record
from app.modules.auth.deps import CurrentUser, get_current_user
from app.modules.thesis import detector, sensitive_terms, service
from app.modules.thesis.check_pdf import render_check
from app.modules.thesis.models import AnonymizationCheck as Check, ThesisVersion

router = APIRouter(prefix="/api/v1/theses/{thesis_id}/sensitive-checks", tags=["sensitive-checks"])


def _history(thesis_id):
    # Do not fetch the full findings (including private excerpts) for each row.
    return (select(Check.id, Check.created_at, Check.thesis_version_id, Check.source_metadata,
                   Check.auto_conclusion, ThesisVersion.version_no,
                   func.jsonb_array_length(Check.findings).label("finding_count"))
            .join(ThesisVersion, ThesisVersion.id == Check.thesis_version_id)
            .where(ThesisVersion.thesis_id == thesis_id)
            .order_by(Check.created_at.desc(), Check.id.desc()))


def _summary(row, current):
    metadata = row.source_metadata or {}
    check = metadata.get("format_check") or {}
    return {
        "id": str(row.id), "created_at": row.created_at.isoformat(), "version_no": row.version_no,
        # An editable version's title can change between two checks.
        "title": metadata.get("title") or "", "origin": metadata.get("origin"), "auto_conclusion": row.auto_conclusion,
        "terms_version": metadata.get("terms_version"), "page_count": metadata.get("page_count"),
        "title_status": metadata.get("title_status"), "finding_count": row.finding_count,
        "format_issue_count": len(check["issues"]) if any(check.get("rules", {}).values()) else None,
        "current": current,
    }


@router.get("")
async def list_checks(
    thesis_id: UUID, request: Request, response: Response,
    offset: int = Query(0, ge=0), limit: int = Query(10, ge=1, le=50),
    current: CurrentUser = Depends(get_current_user), session: AsyncSession = Depends(get_session),
):
    thesis = await service.get_student_thesis(session, current, thesis_id)
    query = _history(thesis.id)
    total = await session.scalar(query.order_by(None).with_only_columns(func.count(), maintain_column_froms=True))
    rows = (await session.execute(query.limit(limit).offset(offset))).all()
    items = []
    for index, row in enumerate(rows, start=offset):
        active = index == 0 and not await sensitive_terms.is_stale(session, thesis, row)
        items.append(_summary(row, active))
    response.headers["Cache-Control"] = "no-store"
    return ok({"total": total, "items": items}, request_id=request.state.request_id)


def _printable_check(row, active, hits):
    # Use identities from this check, never today's student or supervisor record.
    identities = {detector.normalized(hit["identity"]).casefold() for hit in hits if hit["identity"]}

    def redact(value):
        if value and identities:
            key = detector.normalized(value).casefold()
            if any(identity and identity in key for identity in identities):
                return "（已隐去身份信息）"
        return value

    summary = _summary(row, active)
    summary["title"] = redact(summary["title"])
    metadata = dict(row.source_metadata or {})
    metadata.pop("title", None)
    check = metadata.get("format_check")
    if check and identities:
        rules = check["rules"]
        metadata["format_check"] = {
            "rules": {**rules, "required_texts": [redact(term) for term in rules.get("required_texts", [])]},
            "issues": [{**issue, "message": redact(issue["message"])} for issue in check["issues"]],
        }
    printable = [{"field": hit["field"], "source": hit["source"], "severity": hit["severity"],
                  "term": redact(hit["term"]), "pages": hit["pages"]} for hit in hits]
    return summary, metadata, printable


@router.get("/{report_id}/report.pdf")
async def download_check(
    thesis_id: UUID, report_id: UUID, request: Request,
    current: CurrentUser = Depends(get_current_user), session: AsyncSession = Depends(get_session),
):
    thesis = await service.get_student_thesis(session, current, thesis_id)
    query = _history(thesis.id)
    row = (await session.execute(query.where(Check.id == report_id))).one_or_none()
    if row is None:
        raise service._hidden()
    latest_id = await session.scalar(query.with_only_columns(Check.id).limit(1))
    active = latest_id == report_id and not await sensitive_terms.is_stale(session, thesis, row)
    # Group repeated page hits before transfer. Identity values, snippets and internal notes
    # must not reach the renderer. Title checking has its own summary.
    hits = (await session.execute(text("""
        SELECT coalesce(hit->>'source', hit->>'location') AS source, hit->>'field' AS field,
               CASE WHEN hit->>'kind' = 'SCHOOL_TERM' THEN hit->>'matched_text' END AS term,
               hit->>'severity' AS severity,
               CASE WHEN hit->>'field' IN ('student_name', 'supervisor_name', 'student_no')
                    THEN hit->>'matched_text' END AS identity,
               array_agg(DISTINCT (hit->>'page_number')::int)
                   FILTER (WHERE hit->>'page_number' IS NOT NULL) AS pages
        FROM anonymization_checks c CROSS JOIN LATERAL jsonb_array_elements(c.findings) hit
        WHERE c.id = :id AND hit->>'kind' IS DISTINCT FROM 'TITLE_NOT_FOUND'
        GROUP BY 1, 2, 3, 4, 5 ORDER BY 1, 2, 3, 4
    """), {"id": report_id})).mappings().all()
    await record(session, user=current, action="access_check_report", object_type="anonymization_check",
                 object_id=str(report_id), request_id=request.state.request_id)
    await session.commit()
    body = await run_in_threadpool(render_check, *_printable_check(row, active, hits))
    return Response(body, media_type="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="check-{report_id}.pdf"',
        "Cache-Control": "no-store",
    })
