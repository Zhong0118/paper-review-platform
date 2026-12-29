"""Manual secondary disciplines bound to an expert's existing catalog entries."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.engine import make_url

from app.core.config import get_settings

revision = '0037_expert_subdisciplines'
down_revision = '0036_dispatch_matching'
branch_labels = depends_on = None


def upgrade():
    op.add_column('experts', sa.Column('secondary_disciplines', JSONB, nullable=False, server_default='[]'))
    op.create_check_constraint('ck_expert_secondary_disciplines', 'experts',
        "jsonb_typeof(secondary_disciplines) = 'array' AND jsonb_array_length(secondary_disciplines) <= 20 "
        "AND discipline_codes @> jsonb_path_query_array(secondary_disciplines, '$[*].discipline_code')")
    url = get_settings().business_database_url
    if url:
        role = op.get_bind().dialect.identifier_preparer.quote(make_url(url).username)
        op.execute(f'GRANT UPDATE(secondary_disciplines) ON experts TO {role}')


def downgrade():
    op.execute('ALTER TABLE experts NO FORCE ROW LEVEL SECURITY')
    if op.get_bind().scalar(sa.text("SELECT EXISTS(SELECT 1 FROM experts WHERE secondary_disciplines <> '[]'::jsonb)")):
        raise ValueError('0037 downgrade would discard secondary disciplines')
    op.execute('ALTER TABLE experts FORCE ROW LEVEL SECURITY')
    op.drop_constraint('ck_expert_secondary_disciplines', 'experts', type_='check')
    op.drop_column('experts', 'secondary_disciplines')
