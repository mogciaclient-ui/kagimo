-- Additive, no Signal/milqa products/roles/subscriptions/keys/session records are changed.
CREATE TABLE IF NOT EXISTS upmo_session_proofs (
 session_id uuid PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
 interaction_uid text NOT NULL,
 via_qr boolean NOT NULL DEFAULT false,
 verified_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS upmo_login_proofs (
 request_id uuid PRIMARY KEY REFERENCES login_requests(id) ON DELETE CASCADE,
 verified_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS upmo_oidc_grants (
 grant_id text PRIMARY KEY,
 session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 verified_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS upmo_grants_session ON upmo_oidc_grants(session_id);
-- Authentication internals have no anonymous/client Data API permissions.
REVOKE ALL ON upmo_session_proofs,upmo_login_proofs,upmo_oidc_grants FROM PUBLIC;

ALTER TABLE upmo_oidc_grants ADD COLUMN IF NOT EXISTS last_seen_at timestamptz NOT NULL DEFAULT now();
