ALTER TABLE mail_outbox ADD COLUMN IF NOT EXISTS provider_id text;
ALTER TABLE mail_outbox ADD COLUMN IF NOT EXISTS delivery_status text NOT NULL DEFAULT 'pending';
ALTER TABLE mail_outbox ADD COLUMN IF NOT EXISTS last_error_code text;
ALTER TABLE mail_outbox ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE mail_outbox ADD COLUMN IF NOT EXISTS last_checked_at timestamptz;
ALTER TABLE mail_outbox ADD COLUMN IF NOT EXISTS delivered_at timestamptz;
ALTER TABLE mail_outbox ADD COLUMN IF NOT EXISTS acknowledged_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS mail_provider_id ON mail_outbox(provider_id) WHERE provider_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS maintenance_state (
 job text PRIMARY KEY,last_started_at timestamptz,last_success_at timestamptz,last_error_at timestamptz,
 consecutive_failures int NOT NULL DEFAULT 0,last_error_code text,result jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS maintenance_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),started_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz,
 status text NOT NULL DEFAULT 'running',result jsonb NOT NULL DEFAULT '{}',error_code text
);
CREATE INDEX IF NOT EXISTS maintenance_run_started ON maintenance_runs(started_at);
