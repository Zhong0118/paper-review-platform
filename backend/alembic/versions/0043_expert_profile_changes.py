"""Experts propose matching tags. Only platform review may apply them."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.engine import make_url

from app.core.config import get_settings

revision = '0043_expert_profile_changes'
down_revision = '0042_format_check_runs'
branch_labels = depends_on = None


def upgrade():
    op.execute("""CREATE TABLE expert_profile_changes (
        id uuid PRIMARY KEY, expert_id uuid NOT NULL REFERENCES experts(id),
        base_version integer NOT NULL CHECK (base_version > 0),
        proposed jsonb NOT NULL CHECK (jsonb_typeof(proposed) = 'object'),
        status varchar(16) NOT NULL CHECK (status IN ('PENDING','APPROVED','REJECTED')),
        reviewed_by uuid REFERENCES users(id), reason varchar(500),
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
        CHECK ((status = 'PENDING' AND reviewed_by IS NULL AND reason IS NULL)
            OR (status <> 'PENDING' AND reviewed_by IS NOT NULL AND reason IS NOT NULL AND trim(reason) <> '')))""")
    op.execute("""CREATE UNIQUE INDEX one_pending_expert_profile ON expert_profile_changes (expert_id)
                  WHERE status = 'PENDING'""")
    op.create_index('ix_expert_profile_history', 'expert_profile_changes', ['expert_id', 'created_at'])
    op.execute('ALTER TABLE expert_profile_changes ENABLE ROW LEVEL SECURITY')
    op.execute('ALTER TABLE expert_profile_changes FORCE ROW LEVEL SECURITY')
    platform = "(app_role()='platform_reviewer' AND app_actor_id() IS NOT NULL)"
    own = """(app_role()='expert' AND EXISTS (
        SELECT 1 FROM experts e WHERE e.id=expert_profile_changes.expert_id AND e.user_id=app_actor_id()))"""
    op.execute(f'CREATE POLICY profile_read ON expert_profile_changes FOR SELECT USING ({platform} OR {own})')
    op.execute(f"""CREATE POLICY profile_request ON expert_profile_changes FOR INSERT
                   WITH CHECK ({own} AND status='PENDING')""")
    op.execute(f"""CREATE POLICY profile_decide ON expert_profile_changes FOR UPDATE
                   USING ({platform} AND status='PENDING')
                   WITH CHECK ({platform} AND status IN ('APPROVED','REJECTED') AND reviewed_by=app_actor_id())""")
    url = get_settings().business_database_url
    if url and (user := make_url(url).username):
        role = op.get_bind().dialect.identifier_preparer.quote(user)
        op.execute(f'GRANT SELECT, INSERT ON expert_profile_changes TO {role}')
        op.execute(f'GRANT UPDATE(status, reviewed_by, reason, updated_at) ON expert_profile_changes TO {role}')


def downgrade():
    op.execute('ALTER TABLE expert_profile_changes NO FORCE ROW LEVEL SECURITY')
    if op.get_bind().scalar(sa.text('SELECT EXISTS(SELECT 1 FROM expert_profile_changes)')):
        raise ValueError('0043 downgrade would discard expert profile decisions')
    op.drop_table('expert_profile_changes')
