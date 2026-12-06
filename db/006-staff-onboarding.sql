CREATE TABLE IF NOT EXISTS signal_login_access (
 user_id uuid PRIMARY KEY REFERENCES users,
 organization_id uuid NOT NULL REFERENCES organizations,
 enabled boolean NOT NULL DEFAULT false,
 signal_subject text,
 requested_signal_subject text,
 sync_status text NOT NULL DEFAULT 'pending' CHECK(sync_status IN ('pending','ready','failed')),
 operation_id uuid NOT NULL DEFAULT gen_random_uuid(),
 revision integer NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE signal_login_access ADD COLUMN IF NOT EXISTS requested_signal_subject text;
