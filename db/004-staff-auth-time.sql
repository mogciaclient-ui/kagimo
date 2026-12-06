-- Reusing an account session must preserve the actual authentication time.
ALTER TABLE staff_exchanges ADD COLUMN IF NOT EXISTS auth_at timestamptz;
UPDATE staff_exchanges SET auth_at=expires_at-interval '60 seconds' WHERE auth_at IS NULL;
ALTER TABLE staff_exchanges ALTER COLUMN auth_at SET DEFAULT now();
ALTER TABLE staff_exchanges ALTER COLUMN auth_at SET NOT NULL;
