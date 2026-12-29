"""Version school PDF checks with the existing sensitive terms snapshot."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = '0038_material_format_rules'
down_revision = '0037_expert_subdisciplines'
branch_labels = depends_on = None


def _replace_matcher(with_rules):
    # Preserve the file binding, row policies and restricted EXECUTE grants from 0025.
    bind = op.get_bind()
    schema = bind.dialect.identifier_preparer.quote(bind.scalar(sa.text('SELECT current_schema()')))
    rules = 'c.format_rules' if with_rules else 'NULL::jsonb'
    extra = " || jsonb_build_object('format_rules', coalesce(rules, '{}'::jsonb))" if with_rules else ''
    op.execute(f'''CREATE OR REPLACE FUNCTION match_sensitive_terms(target_thesis uuid, target_file uuid, source_texts jsonb)
        RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,{schema},pg_temp AS $$
        DECLARE tenant uuid; config_version integer; matched jsonb; rules jsonb;
        BEGIN
          IF {schema}.app_actor_id() IS NULL OR {schema}.app_role() NOT IN ('student','school_reviewer') THEN RETURN NULL; END IF;
          SELECT t.tenant_id INTO tenant FROM {schema}.theses t
            JOIN {schema}.thesis_version_files l ON l.thesis_version_id=t.current_version_id AND l.thesis_id=t.id
            JOIN {schema}.file_objects f ON f.id=l.file_id AND f.thesis_id=t.id AND f.tenant_id=t.tenant_id
            WHERE t.id=target_thesis AND t.tenant_id={schema}.app_tenant_id()
              AND f.id=target_file AND l.purpose='anonymous' AND f.purpose='anonymous' AND f.completed_at IS NOT NULL;
          IF tenant IS NULL THEN RETURN NULL; END IF;
          IF jsonb_typeof(source_texts) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid check sources'; END IF;
          IF jsonb_array_length(source_texts)>1005 OR octet_length(source_texts::text)>16000000
             OR EXISTS(SELECT 1 FROM jsonb_array_elements(source_texts) d WHERE jsonb_typeof(d)<>'string')
             THEN RAISE EXCEPTION 'invalid check sources'; END IF;
          PERFORM pg_advisory_xact_lock(hashtextextended('sensitive-terms:' || tenant::text, 0));
          SELECT c.version, {rules}, coalesce((SELECT jsonb_agg(term) FROM jsonb_array_elements(c.terms) term
              WHERE EXISTS (SELECT 1 FROM jsonb_array_elements_text(source_texts) doc WHERE strpos(doc,term->>'text')>0)), '[]'::jsonb)
            INTO config_version, rules, matched FROM {schema}.tenant_sensitive_terms c WHERE c.tenant_id=tenant;
          RETURN jsonb_build_object('version',coalesce(config_version,0),'terms',coalesce(matched,'[]'::jsonb)){extra};
        END $$''')


def upgrade():
    op.add_column('tenant_sensitive_terms', sa.Column('format_rules', JSONB, nullable=False, server_default='{}'))
    op.create_check_constraint('ck_material_format_rules', 'tenant_sensitive_terms', "jsonb_typeof(format_rules) = 'object'")
    _replace_matcher(True)


def downgrade():
    op.execute('ALTER TABLE tenant_sensitive_terms NO FORCE ROW LEVEL SECURITY')
    if op.get_bind().scalar(sa.text("SELECT EXISTS(SELECT 1 FROM tenant_sensitive_terms WHERE format_rules <> '{}'::jsonb)")):
        raise ValueError('0038 downgrade would discard material format rules')
    op.execute('ALTER TABLE tenant_sensitive_terms FORCE ROW LEVEL SECURITY')
    _replace_matcher(False)
    op.drop_constraint('ck_material_format_rules', 'tenant_sensitive_terms', type_='check')
    op.drop_column('tenant_sensitive_terms', 'format_rules')
