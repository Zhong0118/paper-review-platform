"""Immutable private format checks independent of submitted materials."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.engine import make_url

from app.core.config import get_settings

revision = '0042_format_check_runs'
down_revision = '0041_student_college'
branch_labels = depends_on = None


def upgrade():
    bind = op.get_bind()
    quote = bind.dialect.identifier_preparer.quote
    schema = quote(bind.scalar(sa.text('SELECT current_schema()')))
    op.create_table('format_check_runs',
        sa.Column('id', sa.Uuid, primary_key=True),
        sa.Column('tenant_id', sa.Uuid, sa.ForeignKey('tenants.id'), nullable=False),
        sa.Column('actor_id', sa.Uuid, sa.ForeignKey('users.id'), nullable=False),
        sa.Column('role', sa.String(32), nullable=False),
        sa.Column('batch', sa.Boolean, nullable=False),
        sa.Column('rules_version', sa.Integer, nullable=False),
        sa.Column('rules', JSONB, nullable=False),
        sa.Column('items', JSONB, nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("jsonb_typeof(items)='array' AND jsonb_array_length(items) BETWEEN 1 AND 20"),
        sa.CheckConstraint("role='school_reviewer' OR (role='student' AND NOT batch AND jsonb_array_length(items)=1)"))
    op.create_index('ix_format_runs_owner', 'format_check_runs', ['tenant_id', 'actor_id', 'role', 'created_at'])
    op.execute('ALTER TABLE format_check_runs ENABLE ROW LEVEL SECURITY')
    op.execute('ALTER TABLE format_check_runs FORCE ROW LEVEL SECURITY')
    own = 'tenant_id=app_tenant_id() AND actor_id=app_actor_id() AND role=app_role()'
    op.execute(f'CREATE POLICY format_read ON format_check_runs FOR SELECT USING ({own})')
    op.execute(f'CREATE POLICY format_add ON format_check_runs FOR INSERT WITH CHECK ({own})')
    # Reuse the owner-only detector policy. Never grant students the terms table.
    op.execute(f"""CREATE FUNCTION current_format_rules() RETURNS TABLE(version integer, rules jsonb)
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,{schema},pg_temp AS $$
          SELECT c.version, c.format_rules FROM {schema}.tenant_sensitive_terms c
          WHERE c.tenant_id={schema}.app_tenant_id() AND {schema}.app_actor_id() IS NOT NULL
            AND {schema}.app_role() IN ('school_reviewer','student')
        $$""")
    op.execute('REVOKE ALL ON FUNCTION current_format_rules() FROM PUBLIC')
    url = get_settings().business_database_url
    if url and (user := make_url(url).username):
        op.execute(f'GRANT SELECT, INSERT ON format_check_runs TO {quote(user)}')
        op.execute(f'GRANT EXECUTE ON FUNCTION current_format_rules() TO {quote(user)}')


def downgrade():
    op.execute('ALTER TABLE format_check_runs NO FORCE ROW LEVEL SECURITY')
    if op.get_bind().scalar(sa.text('SELECT EXISTS(SELECT 1 FROM format_check_runs)')):
        raise ValueError('0042 downgrade would discard format check history')
    op.execute('DROP FUNCTION current_format_rules()')
    op.drop_table('format_check_runs')
