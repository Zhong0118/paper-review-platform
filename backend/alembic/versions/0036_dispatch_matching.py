"""Platform-wide first invitation rules, keyed by discipline."""

from alembic import op
from sqlalchemy import text
from sqlalchemy.engine import make_url

from app.core.config import get_settings

revision = '0036_dispatch_matching'
down_revision = '0035_objection_publication'
branch_labels = depends_on = None


def upgrade():
    op.execute("""
        CREATE TABLE dispatch_matching_rules (
            discipline_code varchar(32) PRIMARY KEY REFERENCES discipline_catalog(code),
            wait_minutes smallint NOT NULL CHECK (wait_minutes BETWEEN 0 AND 10080),
            require_match boolean NOT NULL,
            version integer NOT NULL CHECK (version > 0)
        )
    """)
    op.execute('ALTER TABLE dispatch_matching_rules ENABLE ROW LEVEL SECURITY')
    op.execute('ALTER TABLE dispatch_matching_rules FORCE ROW LEVEL SECURITY')
    platform = "app_actor_id() IS NOT NULL AND app_role()='platform_reviewer'"
    op.execute(f'CREATE POLICY matching_read ON dispatch_matching_rules FOR SELECT USING ({platform})')
    op.execute(f'CREATE POLICY matching_create ON dispatch_matching_rules FOR INSERT WITH CHECK ({platform})')
    op.execute(f'CREATE POLICY matching_edit ON dispatch_matching_rules FOR UPDATE USING ({platform}) WITH CHECK ({platform})')
    url = get_settings().business_database_url
    if url:
        role = op.get_bind().dialect.identifier_preparer.quote(make_url(url).username)
        op.execute(f'GRANT SELECT, INSERT, UPDATE(wait_minutes,require_match,version) ON dispatch_matching_rules TO {role}')


def downgrade():
    op.execute('ALTER TABLE dispatch_matching_rules NO FORCE ROW LEVEL SECURITY')
    if op.get_bind().scalar(text('SELECT EXISTS (SELECT 1 FROM dispatch_matching_rules)')):
        raise ValueError('0036 downgrade would discard dispatch matching rules')
    op.drop_table('dispatch_matching_rules')
