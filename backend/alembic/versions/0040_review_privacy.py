"""Protect expert acknowledgements and expose only publications to students and supervisors."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.engine import make_url

from app.core.config import get_settings

revision = '0040_review_privacy'
down_revision = '0039_retry_pdf'
branch_labels = depends_on = None

SOURCES = (('review_result_versions', 'version_id'), ('review_result_revisions', 'revision_id'))


def _business():
    url = get_settings().business_database_url
    user = make_url(url).username if url else None
    return op.get_bind().dialect.identifier_preparer.quote(user) if user else None


def _actor_privacy(upgrade):
    # Corrections and results_ready events carry the same actor as the private receipt.
    # The 0022 guard needs only three fields, not the identity of the requester.
    bind = op.get_bind()
    definition = bind.scalar(sa.text("SELECT pg_get_functiondef('guard_result_revision()'::regprocedure)"))
    full = 'SELECT * INTO c FROM review_correction_requests'
    limited = 'SELECT id,status,base_result_id INTO c.id,c.status,c.base_result_id FROM review_correction_requests'
    old, new = (full, limited) if upgrade else (limited, full)
    if definition.count(old) != 1:
        raise ValueError('unexpected correction guard definition')
    op.execute(definition.replace(old, new))
    role = _business()
    if role:
        public = {
            'review_correction_requests': '(id, task_id, round_id, tenant_id, base_result_id, base_revision_id, '
                                          'decided_by, status, version, draft_payload, created_at, updated_at)',
            'workflow_events': '(id, tenant_id, thesis_id, from_stage, to_stage, action, reason, request_id, '
                               'payload, created_at, updated_at)',
        }
        for table, columns in public.items():
            before, after = ('', columns) if upgrade else (columns, '')
            op.execute(f'REVOKE SELECT {before} ON {table} FROM {role}')
            op.execute(f'GRANT SELECT {after} ON {table} TO {role}')


def _move_existing(table, key, upgrade):
    # Owner-only migration under transactional DDL locks. Null (unchecked) rows stay untouched.
    op.execute(f'ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY')
    triggers = ['check_summary_immutable']
    if key == 'revision_id':
        triggers.append('result_revision_guard')
    for trigger in triggers:
        op.execute(f'ALTER TABLE {table} DISABLE TRIGGER {trigger}')
    if upgrade:
        op.execute(f'''INSERT INTO review_check_receipts ({key},receipt,created_at,updated_at)
            SELECT id,check_summary,created_at,updated_at FROM {table} WHERE check_summary IS NOT NULL''')
        op.execute(f'''UPDATE {table} SET check_summary=public_review_check(check_summary)
            WHERE check_summary IS NOT NULL''')
    else:
        op.execute(f'''UPDATE {table} v SET check_summary=r.receipt FROM review_check_receipts r
            WHERE r.{key}=v.id''')
    for trigger in triggers:
        op.execute(f'ALTER TABLE {table} ENABLE TRIGGER {trigger}')
    op.execute(f'ALTER TABLE {table} FORCE ROW LEVEL SECURITY')


def upgrade():
    bind = op.get_bind()
    schema = bind.dialect.identifier_preparer.quote(bind.scalar(sa.text('SELECT current_schema()')))
    # The trigger writes the private value just before the parent is inserted.
    op.execute('''CREATE TABLE review_check_receipts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        version_id uuid UNIQUE REFERENCES review_result_versions(id) DEFERRABLE INITIALLY DEFERRED,
        revision_id uuid UNIQUE REFERENCES review_result_revisions(id) DEFERRABLE INITIALLY DEFERRED,
        receipt jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CHECK (num_nonnulls(version_id, revision_id)=1))''')
    op.execute("""CREATE FUNCTION public_review_check(value jsonb) RETURNS jsonb
        LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
        SELECT CASE WHEN jsonb_typeof(value->'rule_version')='string' THEN jsonb_build_object(
            'rule_version', CASE WHEN right(value->>'rule_version', 1+length(value#>>'{similarity,fingerprint}'))
                                      = ':' || (value#>>'{similarity,fingerprint}')
                THEN left(value->>'rule_version', -1-length(value#>>'{similarity,fingerprint}'))
                ELSE regexp_replace(value->>'rule_version', ':[[:xdigit:]]{64}$', '') END,
            'confirmed_at', value->'confirmed_at', 'codes', value->'codes', 'counts', value->'counts')
            ELSE NULL END
        $$""")
    # Old correction replies are readable by their requester. Keep the key and
    # decision intact but apply the same projection as for new replies.
    op.execute('ALTER TABLE idempotency_keys NO FORCE ROW LEVEL SECURITY')
    op.execute("""UPDATE idempotency_keys
        SET response_body = jsonb_set(response_body, '{revision,check_summary}',
            public_review_check(response_body #> '{revision,check_summary}'))
        WHERE route LIKE 'correction:%'
          AND jsonb_typeof(response_body #> '{revision,check_summary}')='object'
          AND response_body #> '{revision,check_summary}' IS DISTINCT FROM
              public_review_check(response_body #> '{revision,check_summary}')""")
    op.execute('ALTER TABLE idempotency_keys FORCE ROW LEVEL SECURITY')
    op.execute(f'''CREATE FUNCTION store_review_check() RETURNS trigger LANGUAGE plpgsql
        SET search_path=pg_catalog,{schema},pg_temp AS $$
        BEGIN
            IF TG_TABLE_NAME='review_result_versions' THEN
                INSERT INTO review_check_receipts (version_id,receipt) VALUES (NEW.id,NEW.check_summary);
            ELSE
                INSERT INTO review_check_receipts (revision_id,receipt) VALUES (NEW.id,NEW.check_summary);
            END IF;
            NEW.check_summary := public_review_check(NEW.check_summary);
            RETURN NEW;
        END $$''')
    for table, key in SOURCES:
        _move_existing(table, key, True)
        op.execute(f'''CREATE TRIGGER store_review_check BEFORE INSERT ON {table}
            FOR EACH ROW WHEN (NEW.check_summary IS NOT NULL) EXECUTE FUNCTION store_review_check()''')
    # Flush only the backfill FK checks before the remaining DDL, preserving
    # deferred checks for new result inserts in this transaction.
    refs = 'review_check_receipts_version_id_fkey, review_check_receipts_revision_id_fkey'
    op.execute(f'SET CONSTRAINTS {refs} IMMEDIATE')
    op.execute(f'SET CONSTRAINTS {refs} DEFERRED')
    op.execute('''CREATE TRIGGER check_receipts_immutable BEFORE UPDATE OR DELETE ON review_check_receipts
        FOR EACH ROW EXECUTE FUNCTION guard_publication_immutable()''')
    op.execute('ALTER TABLE review_check_receipts ENABLE ROW LEVEL SECURITY')
    op.execute('ALTER TABLE review_check_receipts FORCE ROW LEVEL SECURITY')
    op.execute("""CREATE POLICY receipts_read ON review_check_receipts FOR SELECT USING (
        app_role()='expert' AND app_actor_id() IS NOT NULL AND (
            EXISTS (SELECT 1 FROM review_result_versions v WHERE v.id=review_check_receipts.version_id)
            OR EXISTS (SELECT 1 FROM review_result_revisions v WHERE v.id=review_check_receipts.revision_id)))""")
    op.execute("""CREATE POLICY receipts_insert ON review_check_receipts FOR INSERT WITH CHECK (
        pg_trigger_depth()=1 AND app_role()='expert' AND app_actor_id() IS NOT NULL)""")
    role = _business()
    if role:
        op.execute(f'GRANT SELECT, INSERT ON review_check_receipts TO {role}')
    # Retain all existing task/tenant checks. Publication access must not unlock originals.
    op.execute("""CREATE POLICY results_private ON review_result_versions AS RESTRICTIVE FOR SELECT
        USING (app_role() IN ('expert','school_reviewer'))""")
    _actor_privacy(True)


def downgrade():
    _actor_privacy(False)
    op.execute('DROP POLICY results_private ON review_result_versions')
    op.execute('ALTER TABLE review_check_receipts NO FORCE ROW LEVEL SECURITY')
    for table, key in SOURCES:
        op.execute(f'DROP TRIGGER store_review_check ON {table}')
        _move_existing(table, key, False)
    op.execute('DROP FUNCTION store_review_check()')
    op.execute('DROP FUNCTION public_review_check(jsonb)')
    op.drop_table('review_check_receipts')
