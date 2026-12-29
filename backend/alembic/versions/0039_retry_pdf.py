"""Allow new previews after cancellation without deleting the old operation."""
from alembic import op
import sqlalchemy as sa

revision = '0039_retry_pdf'
down_revision = '0038_material_format_rules'
branch_labels = depends_on = None

TABLE = 'pdf_transform_operations'
NAME = 'uq_pdf_transform_request'
COLUMNS = ['created_by', 'request_hash']


def upgrade():
    op.drop_constraint(NAME, TABLE, type_='unique')
    op.create_index(NAME, TABLE, COLUMNS, unique=True, postgresql_where=sa.text("status <> 'CANCELLED'"))


def downgrade():
    # Restoring uniqueness fails transactionally if any cancelled requests were retried.
    op.drop_index(NAME, table_name=TABLE)
    op.create_unique_constraint(NAME, TABLE, COLUMNS)
