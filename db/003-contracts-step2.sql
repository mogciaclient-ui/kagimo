ALTER TABLE organizations ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES users;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS product_id text REFERENCES products;
UPDATE audit_logs SET product_id=after_value->>'product_id' WHERE product_id IS NULL AND action IN ('staff.subscription_updated','staff.subscription_state') AND EXISTS(SELECT 1 FROM products WHERE id=after_value->>'product_id');
CREATE TABLE IF NOT EXISTS organization_contract_integrations (
 organization_id uuid REFERENCES organizations, product_id text REFERENCES products,PRIMARY KEY(organization_id,product_id)
);
INSERT INTO organization_contract_integrations(organization_id,product_id) SELECT id,'signal' FROM organizations WHERE contracts_managed ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS product_webhooks (
 product_id text PRIMARY KEY REFERENCES products,url text NOT NULL,secret_env text NOT NULL,enabled boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS webhook_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),product_id text NOT NULL REFERENCES products,organization_id uuid NOT NULL REFERENCES organizations,subscription_id uuid NOT NULL REFERENCES subscriptions,revision int NOT NULL,payload jsonb NOT NULL,
 attempts int NOT NULL DEFAULT 0,next_attempt_at timestamptz NOT NULL DEFAULT now(),delivered_at timestamptz,last_error text,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(subscription_id,revision)
);
CREATE INDEX IF NOT EXISTS webhook_due ON webhook_outbox(next_attempt_at) WHERE delivered_at IS NULL;
ALTER TABLE plans ADD COLUMN IF NOT EXISTS revision int NOT NULL DEFAULT 1;
ALTER TABLE invitations ADD COLUMN IF NOT EXISTS delivery_failed boolean NOT NULL DEFAULT false;
