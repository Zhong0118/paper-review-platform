"""Preserve the publication number a student confirmed when filing an objection."""
from alembic import op
import sqlalchemy as sa

revision = "0035_objection_publication"
down_revision = "0034_public_revision_advice"
branch_labels = depends_on = None


def upgrade():
    # The currently active publication may be newer than a historical objection.
    op.add_column("objections", sa.Column("publication_no", sa.Integer(), nullable=True))
    op.create_check_constraint("ck_objections_publication_no", "objections", "publication_no > 0")
    op.execute("""
        CREATE FUNCTION guard_objection_publication() RETURNS trigger LANGUAGE plpgsql
        SET search_path = pg_catalog AS $$
        BEGIN
            RAISE EXCEPTION 'objection publication is immutable' USING ERRCODE = '42501';
        END
        $$
    """)
    op.execute("""
        CREATE TRIGGER objection_publication_guard BEFORE UPDATE ON objections
        FOR EACH ROW WHEN (NEW.publication_no IS DISTINCT FROM OLD.publication_no)
        EXECUTE FUNCTION guard_objection_publication()
    """)


def downgrade():
    # Match the existing transactional downgrade checks under forced RLS.
    op.execute("ALTER TABLE objections NO FORCE ROW LEVEL SECURITY")
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM objections WHERE publication_no IS NOT NULL)")):
        raise ValueError("0035 downgrade would discard objection publication numbers")
    op.execute("ALTER TABLE objections FORCE ROW LEVEL SECURITY")
    op.execute("DROP TRIGGER objection_publication_guard ON objections")
    op.execute("DROP FUNCTION guard_objection_publication()")
    op.drop_constraint("ck_objections_publication_no", "objections", type_="check")
    op.drop_column("objections", "publication_no")
