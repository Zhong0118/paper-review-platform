from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey, ForeignKeyConstraint, Index, Integer, String, Text, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.mixins import BaseModel


class Objection(BaseModel):
    __tablename__ = "objections"
    __table_args__ = (
        CheckConstraint("publication_no > 0", name="ck_objections_publication_no"),
        ForeignKeyConstraint(["thesis_id", "tenant_id"], ["theses.id", "theses.tenant_id"],
                             name="fk_objections_thesis_tenant"),
        ForeignKeyConstraint(["student_membership_id", "tenant_id"],
                             ["tenant_user_memberships.id", "tenant_user_memberships.tenant_id"],
                             name="fk_objections_member_tenant"),
        Index(
            "uq_objections_open_per_thesis",
            "thesis_id",
            unique=True,
            postgresql_where=text("status IN ('SUBMITTED', 'PROCESSING')"),
        ),
    )

    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"), nullable=False)
    thesis_id: Mapped[UUID] = mapped_column(ForeignKey("theses.id"), nullable=False)
    publication_no: Mapped[int | None] = mapped_column(Integer, nullable=True)
    student_membership_id: Mapped[UUID] = mapped_column(ForeignKey("tenant_user_memberships.id"), nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    request: Mapped[str] = mapped_column(Text, nullable=False, default="")
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="SUBMITTED")
    channel: Mapped[str | None] = mapped_column(String(32), nullable=True)
    conclusion: Mapped[str | None] = mapped_column(Text, nullable=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
