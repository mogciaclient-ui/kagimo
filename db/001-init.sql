CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE IF NOT EXISTS organizations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended')),
 auth_policy text NOT NULL DEFAULT 'all' CHECK(auth_policy IN ('mobile','all'))
);
CREATE TABLE IF NOT EXISTS users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, email text UNIQUE NOT NULL,
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended')), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS memberships (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES organizations,
 user_id uuid NOT NULL REFERENCES users, is_admin boolean NOT NULL DEFAULT false,
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended')), UNIQUE(organization_id,user_id)
);
CREATE TABLE IF NOT EXISTS products (
 id text PRIMARY KEY, name text NOT NULL, client_id text UNIQUE NOT NULL, redirect_uris jsonb NOT NULL DEFAULT '[]', logout_uri text
);
INSERT INTO products(id,name,client_id) VALUES ('signal','Signal.','signal') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS product_roles (
 membership_id uuid NOT NULL REFERENCES memberships, product text NOT NULL REFERENCES products,
 role text NOT NULL CHECK(role IN ('owner','editor','approver','viewer')), PRIMARY KEY(membership_id,product)
);
CREATE TABLE IF NOT EXISTS credentials (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users,
 credential_id text UNIQUE NOT NULL, public_key bytea NOT NULL, sign_count bigint NOT NULL,
 transports jsonb NOT NULL DEFAULT '[]', device_name text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), last_used_at timestamptz, revoked_at timestamptz
);
CREATE TABLE IF NOT EXISTS invitations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES organizations,
 email text NOT NULL, name text NOT NULL, roles jsonb NOT NULL, is_admin boolean NOT NULL DEFAULT false,
 token_hash text UNIQUE NOT NULL, expires_at timestamptz NOT NULL DEFAULT now()+interval '72 hours',
 used_at timestamptz, revoked_at timestamptz, invited_by uuid REFERENCES users,
 created_at timestamptz NOT NULL DEFAULT now(), reset_user_id uuid REFERENCES users
);
CREATE TABLE IF NOT EXISTS enrollment_transfers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), invitation_id uuid NOT NULL REFERENCES invitations,
 token_hash text UNIQUE NOT NULL, expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes', used_at timestamptz
);
CREATE TABLE IF NOT EXISTS login_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id text NOT NULL REFERENCES products,
 qr_secret_hash text NOT NULL, browser_secret_hash text NOT NULL, number smallint NOT NULL CHECK(number BETWEEN 10 AND 99),
 candidates jsonb NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','scanned','approved','completed','denied','expired')),
 user_id uuid REFERENCES users, credential_id uuid REFERENCES credentials, interaction_uid text,
 pc_ip text, pc_user_agent text, pc_location text NOT NULL DEFAULT '場所を特定できません',
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now()+interval '60 seconds',
 approved_at timestamptz, completed_at timestamptz
);
CREATE TABLE IF NOT EXISTS sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), token_hash text UNIQUE NOT NULL,
 user_id uuid NOT NULL REFERENCES users, credential_id uuid REFERENCES credentials,
 kind text NOT NULL CHECK(kind IN ('mobile','pc')), device_name text NOT NULL,
 auth_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(),
 last_seen_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 revoked_at timestamptz
);
CREATE TABLE IF NOT EXISTS product_sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users,
 product_id text NOT NULL REFERENCES products, login_request_id uuid REFERENCES login_requests ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz
);
CREATE TABLE IF NOT EXISTS audit_logs (
 id bigserial PRIMARY KEY, organization_id uuid REFERENCES organizations, user_id uuid REFERENCES users,
 action text NOT NULL, target text, ip text, user_agent text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_org_time ON audit_logs(organization_id,created_at DESC);
CREATE TABLE IF NOT EXISTS webauthn_challenges (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), browser_hash text NOT NULL, challenge text NOT NULL,
 purpose text NOT NULL, context jsonb NOT NULL, expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes'
);
CREATE TABLE IF NOT EXISTS rate_limits (
 key text PRIMARY KEY, count integer NOT NULL DEFAULT 1, reset_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS mail_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), recipient text NOT NULL, subject text NOT NULL,
 html text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz, attempts integer NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS oidc_store (
 model text NOT NULL, id text NOT NULL, payload jsonb NOT NULL, expires_at timestamptz,
 PRIMARY KEY(model,id)
);
CREATE INDEX IF NOT EXISTS oidc_payload_uid ON oidc_store ((payload->>'uid'));
CREATE INDEX IF NOT EXISTS oidc_payload_grant ON oidc_store ((payload->>'grantId'));
CREATE TABLE IF NOT EXISTS device_enrollments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users,
 token_hash text UNIQUE NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','ready','approved')),
 credential_data jsonb, device_name text, expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes'
);
ALTER TABLE product_sessions DROP CONSTRAINT IF EXISTS product_sessions_login_request_id_fkey;
ALTER TABLE product_sessions ADD CONSTRAINT product_sessions_login_request_id_fkey FOREIGN KEY(login_request_id) REFERENCES login_requests(id) ON DELETE SET NULL;
