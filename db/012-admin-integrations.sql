-- Additive migration: existing subscription IDs and APIs remain valid.
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE products ADD COLUMN IF NOT EXISTS slug text;
UPDATE products SET slug=id WHERE slug IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS products_slug ON products(slug);
ALTER TABLE products ADD COLUMN IF NOT EXISTS connection_type text NOT NULL DEFAULT 'api' CHECK(connection_type IN ('api','oidc','saml','gateway'));
ALTER TABLE products ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','syncing','error','suspended'));
ALTER TABLE products ADD COLUMN IF NOT EXISTS logo_url text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS last_synced_at timestamptz;
ALTER TABLE products ADD COLUMN IF NOT EXISTS last_sync_result text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS connection_verified_at timestamptz;
ALTER TABLE subscriptions DROP CONSTRAINT IF EXISTS subscriptions_status_check;
ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_status_check CHECK(status IN ('trial','active','suspended','ended'));
CREATE TABLE IF NOT EXISTS contract_members (
 contract_id uuid NOT NULL REFERENCES subscriptions(id), user_id uuid NOT NULL REFERENCES users(id), role text NOT NULL CHECK(role IN ('owner','editor','approver','viewer')), created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(contract_id,user_id)
);
INSERT INTO contract_members(contract_id,user_id,role)
 SELECT s.id,m.user_id,r.role FROM subscriptions s JOIN memberships m ON m.organization_id=s.organization_id JOIN product_roles r ON r.membership_id=m.id AND r.product=s.product_id WHERE s.status<>'ended' AND m.status='active' ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS sync_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),product_id text NOT NULL REFERENCES products(id),actor_id uuid REFERENCES users(id),started_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz,result text NOT NULL DEFAULT 'running' CHECK(result IN ('running','success','error')),error_message text
);
CREATE INDEX IF NOT EXISTS sync_jobs_product ON sync_jobs(product_id,started_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS sync_jobs_running ON sync_jobs(product_id) WHERE result='running';
CREATE TABLE IF NOT EXISTS product_connections (
 product_id text PRIMARY KEY REFERENCES products(id),config jsonb NOT NULL DEFAULT '{}',api_key_encrypted text,updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS oidc_clients (
 product_id text PRIMARY KEY REFERENCES products(id),client_id text UNIQUE NOT NULL,client_secret_hash text NOT NULL,redirect_uris jsonb NOT NULL,scopes text NOT NULL DEFAULT 'openid profile email',backchannel_logout_uri text,revision int NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS external_grants (
 grant_id text PRIMARY KEY,client_id text NOT NULL REFERENCES oidc_clients(client_id),contract_id uuid NOT NULL REFERENCES subscriptions(id),user_id uuid NOT NULL REFERENCES users(id),session_id uuid NOT NULL REFERENCES sessions(id),created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS logout_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),client_id text NOT NULL, user_id uuid NOT NULL,grant_id text NOT NULL,logout_uri text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),delivered_at timestamptz,attempts int NOT NULL DEFAULT 0,next_attempt_at timestamptz NOT NULL DEFAULT now(),last_error text
);
CREATE OR REPLACE VIEW contracts WITH (security_invoker=true) AS
 SELECT s.id,s.organization_id,s.product_id,s.plan_id,s.status,s.starts_on AS start_date,s.ends_on AS end_date,
 COALESCE((SELECT jsonb_object_agg(e.key,e."limit") FROM entitlements e WHERE e.subscription_id=s.id),'{}'::jsonb) AS limits FROM subscriptions s;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['contract_members','sync_jobs','product_connections','oidc_clients','external_grants','logout_jobs'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='kagimo_runtime') THEN
 EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON %I TO kagimo_runtime',t);
 EXECUTE format('DROP POLICY IF EXISTS runtime_access ON %I',t);
 EXECUTE format('CREATE POLICY runtime_access ON %I TO kagimo_runtime USING(true) WITH CHECK(true)',t);
 END IF;
 EXECUTE format('REVOKE ALL ON %I FROM PUBLIC',t);
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='kagimo_runtime') THEN GRANT SELECT ON contracts TO kagimo_runtime; END IF;
END $$;
CREATE TABLE IF NOT EXISTS external_session_proofs (
 session_id uuid PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,interaction_uid text NOT NULL,via_qr boolean NOT NULL DEFAULT false,verified_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE external_session_proofs ENABLE ROW LEVEL SECURITY;
ALTER TABLE external_session_proofs FORCE ROW LEVEL SECURITY;
REVOKE ALL ON external_session_proofs FROM PUBLIC;
DO $$ DECLARE t text; BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='kagimo_runtime') THEN
 GRANT SELECT,INSERT,UPDATE,DELETE ON external_session_proofs TO kagimo_runtime;
 DROP POLICY IF EXISTS runtime_access ON external_session_proofs;
 CREATE POLICY runtime_access ON external_session_proofs TO kagimo_runtime USING(true) WITH CHECK(true);
 END IF;
 FOREACH t IN ARRAY ARRAY['contract_members','sync_jobs','product_connections','oidc_clients','external_grants','logout_jobs','external_session_proofs'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE format('REVOKE ALL ON %I FROM anon',t); END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE format('REVOKE ALL ON %I FROM authenticated',t); END IF;
 END LOOP;
END $$;
REVOKE ALL ON contracts FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON contracts FROM anon; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON contracts FROM authenticated; END IF;
END $$;
