-- Only dedicated milqa proof records. Expired grants cannot be resurrected.
ALTER TABLE milqa_oidc_grants ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
UPDATE milqa_oidc_grants SET last_seen_at=verified_at WHERE last_seen_at IS NULL;
ALTER TABLE milqa_oidc_grants ALTER COLUMN last_seen_at SET DEFAULT now();
ALTER TABLE milqa_oidc_grants ALTER COLUMN last_seen_at SET NOT NULL;
