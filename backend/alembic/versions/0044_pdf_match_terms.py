"""Bind extracted anonymous keyword fingerprints to the submitted version."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = '0044_pdf_match_terms'
down_revision = '0043_expert_profile_changes'
branch_labels = depends_on = None


def upgrade():
    op.add_column('thesis_versions', sa.Column('pdf_keyword_hashes', JSONB, nullable=True))


def downgrade():
    # The migration owner cannot otherwise check rows hidden by forced RLS.
    op.execute('ALTER TABLE thesis_versions NO FORCE ROW LEVEL SECURITY')
    if op.get_bind().scalar(sa.text('SELECT EXISTS(SELECT 1 FROM thesis_versions WHERE pdf_keyword_hashes IS NOT NULL)')):
        raise RuntimeError('Downgrade would discard submitted PDF keyword evidence')
    op.execute('ALTER TABLE thesis_versions FORCE ROW LEVEL SECURITY')
    op.drop_column('thesis_versions', 'pdf_keyword_hashes')
