-- Run as database owner after enabling pg_cron, pg_net and supabase_vault
-- Provision CRON_SECRET in Vercel and the matching Vault secret separately
-- Never embed the token in this file or cron.job.command
REVOKE ALL ON SCHEMA cron, net, vault FROM PUBLIC, anon, authenticated, service_role, kagimo_runtime;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'kagimo-maintenance-token') THEN
    RAISE EXCEPTION 'Provision the kagimo-maintenance-token Vault secret first';
  END IF;
END $$;

SELECT cron.schedule(
  'kagimo-maintenance-every-minute', '* * * * *',
  $job$SELECT net.http_get(
    url := 'https://www.kagimo.app/api/cron/maintenance',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (
      SELECT decrypted_secret FROM vault.decrypted_secrets
      WHERE name = 'kagimo-maintenance-token'
    )),
    timeout_milliseconds := 55000
  );$job$
);

-- 03:15 Asia/Tokyo, retaining 30 days of scheduler history
SELECT cron.schedule(
  'kagimo-cron-history-cleanup', '15 18 * * *',
  $job$DELETE FROM cron.job_run_details
  WHERE end_time < now() - interval '30 days'
    AND jobid IN (SELECT jobid FROM cron.job WHERE jobname IN (
      'kagimo-maintenance-every-minute', 'kagimo-cron-history-cleanup'
    ));$job$
);
