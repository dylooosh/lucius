-- Operator-only, after migrations/restore, in the dedicated Lucius database.
-- Never run through the application's runtime connection.
BEGIN;
SELECT pg_advisory_xact_lock(74219021);
DO $hardening$
DECLARE
 mutable_tables text[] := ARRAY['owners','plaid_items','accounts','transactions','budget_versions','rules','events','questions','messages','call_sessions','jobs','outbox','provider_health','provider_incidents','obligations','forecast_income','goals','message_delivery'];
 append_tables text[] := ARRAY['transaction_versions','transaction_annotations','rule_revisions','finance_snapshots','audit_log','balance_snapshots','liability_snapshots','delivery_events'];
 known_tables text[];
 item record;
BEGIN
 IF NOT (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) THEN RAISE EXCEPTION 'privileged_database_operator_required'; END IF;
 IF current_database() !~ '^lucius(_[a-z0-9_]+)?$' THEN RAISE EXCEPTION 'unexpected_app_database'; END IF;
 known_tables:=mutable_tables||append_tables||ARRAY['schema_migrations'];
 IF EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='public' AND NOT(tablename=ANY(known_tables))) THEN RAISE EXCEPTION 'unexpected_table_review_required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='lucius_owner') THEN CREATE ROLE lucius_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='lucius_owner' AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)) OR pg_has_role('lucius','lucius_owner','MEMBER') THEN RAISE EXCEPTION 'unsafe_migration_owner'; END IF;
 IF EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid='lucius_owner'::regrole OR member='lucius_owner'::regrole) THEN RAISE EXCEPTION 'unsafe_migration_owner'; END IF;
 ALTER ROLE lucius NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
 EXECUTE format('ALTER DATABASE %I OWNER TO lucius_owner',current_database());
 EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC,lucius',current_database());
 EXECUTE format('GRANT CONNECT ON DATABASE %I TO lucius',current_database());
 ALTER SCHEMA public OWNER TO lucius_owner;
 REVOKE ALL ON SCHEMA public FROM PUBLIC,lucius;
 GRANT USAGE ON SCHEMA public TO lucius;
 FOR item IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
  EXECUTE format('ALTER TABLE public.%I OWNER TO lucius_owner',item.tablename);
  EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC,lucius',item.tablename);
  EXECUTE format('GRANT SELECT ON TABLE public.%I TO lucius',item.tablename);
  IF item.tablename=ANY(mutable_tables) THEN EXECUTE format('GRANT INSERT,UPDATE ON TABLE public.%I TO lucius',item.tablename); END IF;
  IF item.tablename=ANY(append_tables) THEN EXECUTE format('GRANT INSERT ON TABLE public.%I TO lucius',item.tablename); END IF;
 END LOOP;
 GRANT DELETE ON TABLE public.obligations,public.forecast_income TO lucius;
END
$hardening$;
COMMIT;
