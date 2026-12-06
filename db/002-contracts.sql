ALTER TABLE organizations ADD COLUMN IF NOT EXISTS contracts_managed boolean NOT NULL DEFAULT false;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS contact_name text NOT NULL DEFAULT '';
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS note text NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN IF NOT EXISTS admin_url text;
UPDATE products SET admin_url='https://signal-tool.com/operator' WHERE id='signal' AND admin_url IS NULL;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS before_value jsonb;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS after_value jsonb;
CREATE TABLE IF NOT EXISTS entitlement_definitions (
 product_id text REFERENCES products, key text, label text NOT NULL, unit text NOT NULL, sort_order int NOT NULL DEFAULT 0, PRIMARY KEY(product_id,key)
);
INSERT INTO entitlement_definitions(product_id,key,label,unit) VALUES('signal','sns_accounts','SNSアカウント','個') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS plans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),product_id text NOT NULL REFERENCES products,name text NOT NULL,default_limits jsonb NOT NULL DEFAULT '{}',is_active boolean NOT NULL DEFAULT true,UNIQUE(id,product_id)
);
CREATE TABLE IF NOT EXISTS subscriptions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL REFERENCES organizations,product_id text NOT NULL REFERENCES products,plan_id uuid,
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','ended')),starts_on date NOT NULL,ends_on date CHECK(ends_on>=starts_on),note text NOT NULL DEFAULT '',updated_by uuid REFERENCES users,updated_at timestamptz NOT NULL DEFAULT now(),revision int NOT NULL DEFAULT 1,
 FOREIGN KEY(plan_id,product_id) REFERENCES plans(id,product_id),UNIQUE(id,product_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS subscription_current ON subscriptions(organization_id,product_id) WHERE status<>'ended';
CREATE TABLE IF NOT EXISTS entitlements (
 subscription_id uuid NOT NULL,product_id text NOT NULL,key text NOT NULL,"limit" bigint CHECK("limit">=0),PRIMARY KEY(subscription_id,key),
 FOREIGN KEY(subscription_id,product_id) REFERENCES subscriptions(id,product_id),FOREIGN KEY(product_id,key) REFERENCES entitlement_definitions(product_id,key)
);
CREATE TABLE IF NOT EXISTS usage_snapshots (
 organization_id uuid REFERENCES organizations,product_id text,key text,value bigint NOT NULL CHECK(value>=0),reported_at timestamptz NOT NULL,received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,product_id,key),FOREIGN KEY(product_id,key) REFERENCES entitlement_definitions(product_id,key)
);
CREATE TABLE IF NOT EXISTS staff (
 user_id uuid PRIMARY KEY REFERENCES users,role text NOT NULL CHECK(role IN ('owner','manager','support','viewer')),products jsonb NOT NULL DEFAULT '[]',status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended'))
);
CREATE TABLE IF NOT EXISTS staff_sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),token_hash text UNIQUE NOT NULL,user_id uuid NOT NULL REFERENCES users,credential_id uuid NOT NULL REFERENCES credentials,
 auth_at timestamptz NOT NULL DEFAULT now(),last_seen_at timestamptz NOT NULL DEFAULT now(),created_at timestamptz NOT NULL DEFAULT now(),revoked_at timestamptz
);
CREATE TABLE IF NOT EXISTS staff_exchanges (
 token_hash text PRIMARY KEY,user_id uuid NOT NULL REFERENCES users,credential_id uuid NOT NULL REFERENCES credentials,expires_at timestamptz NOT NULL DEFAULT now()+interval '60 seconds'
);
CREATE TABLE IF NOT EXISTS product_api_clients (
 client_id text PRIMARY KEY,product_id text NOT NULL REFERENCES products,secret_hash text NOT NULL,status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended'))
);
CREATE TABLE IF NOT EXISTS product_api_tokens (
 token_hash text PRIMARY KEY,client_id text NOT NULL REFERENCES product_api_clients,expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes'
);
CREATE TABLE IF NOT EXISTS contract_integrations (
 product_id text PRIMARY KEY REFERENCES products,enabled boolean NOT NULL DEFAULT false
);
INSERT INTO contract_integrations(product_id) VALUES('signal') ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION retain_subscription_history() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'Subscriptions must be ended, never deleted'; END$$;
DROP TRIGGER IF EXISTS subscription_history ON subscriptions;
CREATE TRIGGER subscription_history BEFORE DELETE ON subscriptions FOR EACH ROW EXECUTE FUNCTION retain_subscription_history();
