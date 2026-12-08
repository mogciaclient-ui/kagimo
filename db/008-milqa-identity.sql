-- Additive, no Signal products/roles/subscriptions/keys/session records are changed.
CREATE TABLE IF NOT EXISTS milqa_session_proofs (
 session_id uuid PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
 interaction_uid text NOT NULL,
 via_qr boolean NOT NULL DEFAULT false,
 verified_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS milqa_login_proofs (
 request_id uuid PRIMARY KEY REFERENCES login_requests(id) ON DELETE CASCADE,
 verified_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS milqa_oidc_grants (
 grant_id text PRIMARY KEY,
 session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 verified_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS milqa_grants_session ON milqa_oidc_grants(session_id);
-- Authentication internals have no anonymous/client Data API permissions.
REVOKE ALL ON milqa_session_proofs,milqa_login_proofs,milqa_oidc_grants FROM PUBLIC;
