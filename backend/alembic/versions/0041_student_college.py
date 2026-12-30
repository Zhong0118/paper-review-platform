"""Allow the school to move a student to another active college in that school."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.engine import make_url

from app.core.config import get_settings

revision = "0041_student_college"
down_revision = "0040_review_privacy"
branch_labels = depends_on = None


def _business():
    url = get_settings().business_database_url
    user = make_url(url).username if url else None
    return op.get_bind().dialect.identifier_preparer.quote(user) if user else None


def upgrade():
    bind = op.get_bind()
    schema = bind.dialect.identifier_preparer.quote(bind.scalar(sa.text("SELECT current_schema()")))
    # Existing UPDATE policies also authorize staff maintenance and self-locks.
    # Narrow only a real organization change, preserving all existing guards.
    op.execute(f"""CREATE FUNCTION guard_student_college() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
        SET search_path=pg_catalog,{schema},pg_temp AS $$
        BEGIN
          IF app_actor_id() IS NULL OR app_role() IS DISTINCT FROM 'school_reviewer'
             OR app_tenant_id() IS DISTINCT FROM OLD.tenant_id OR NEW.tenant_id <> OLD.tenant_id
             OR OLD.membership_type <> 'STUDENT' OR NEW.membership_type <> 'STUDENT'
             OR NOT EXISTS (
               SELECT 1 FROM organizations o JOIN tenants t ON t.id = o.tenant_id
               WHERE o.id = NEW.organization_id AND o.tenant_id = OLD.tenant_id
                 AND o.is_active AND o.org_type = 'COLLEGE' AND t.status = 'ACTIVE'
             ) THEN
            RAISE EXCEPTION 'student college change denied' USING ERRCODE='42501';
          END IF;
          RETURN NEW;
        END $$""")
    op.execute("REVOKE ALL ON FUNCTION guard_student_college() FROM PUBLIC")
    op.execute("""CREATE TRIGGER student_college_guard BEFORE UPDATE OF organization_id ON tenant_user_memberships
        FOR EACH ROW WHEN (OLD.organization_id IS DISTINCT FROM NEW.organization_id)
        EXECUTE FUNCTION guard_student_college()""")
    role = _business()
    if role:
        op.execute(f"GRANT UPDATE (organization_id) ON tenant_user_memberships TO {role}")


def downgrade():
    role = _business()
    if role:
        op.execute(f"REVOKE UPDATE (organization_id) ON tenant_user_memberships FROM {role}")
    op.execute("DROP TRIGGER student_college_guard ON tenant_user_memberships")
    op.execute("DROP FUNCTION guard_student_college()")
