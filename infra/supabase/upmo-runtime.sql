-- Apply only after db/011-upmo-identity.sql, as owner in kagimo private schema.
-- New upmo tables only. No grants/policies on existing product tables are changed.
DO $hardening$
DECLARE tbl text; role_name text;
BEGIN
 IF current_schema()<>'kagimo' THEN RAISE EXCEPTION 'Expected private kagimo schema'; END IF;
 FOREACH tbl IN ARRAY ARRAY['upmo_session_proofs','upmo_login_proofs','upmo_oidc_grants'] LOOP
  EXECUTE format('ALTER TABLE kagimo.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE kagimo.%I FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('REVOKE ALL ON kagimo.%I FROM PUBLIC',tbl);
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') LOOP
   EXECUTE format('REVOKE ALL ON kagimo.%I FROM %I',tbl,role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='kagimo_runtime') THEN
   EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON kagimo.%I TO kagimo_runtime',tbl);
   IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='kagimo' AND tablename=tbl AND policyname='upmo_runtime_access') THEN
    EXECUTE format('CREATE POLICY upmo_runtime_access ON kagimo.%I TO kagimo_runtime USING (true) WITH CHECK (true)',tbl);
   END IF;
  END IF;
 END LOOP;
END;
$hardening$;
