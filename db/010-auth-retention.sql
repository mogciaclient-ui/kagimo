-- Scheduled cleanup only. Active accounts, passkeys, company access and contracts are retained.
CREATE OR REPLACE FUNCTION kagimo.purge_expired_auth_data() RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=kagimo,pg_catalog AS $retention$
BEGIN
 PERFORM pg_advisory_xact_lock(487001,10);
 WITH expired AS (
  DELETE FROM milqa_oidc_grants g WHERE g.verified_at<=now()-interval '1 hour'
   OR g.last_seen_at<=now()-interval '30 minutes'
   OR NOT EXISTS(SELECT 1 FROM sessions s JOIN credentials c ON c.id=s.credential_id
    JOIN users u ON u.id=s.user_id WHERE s.id=g.session_id AND s.expires_at>now()
    AND s.revoked_at IS NULL AND c.revoked_at IS NULL AND u.status='active')
  RETURNING grant_id
 ) DELETE FROM oidc_store o USING expired e
   WHERE (o.model='Grant' AND o.id=e.grant_id)
    OR (o.model IN ('AccessToken','AuthorizationCode','RefreshToken') AND o.payload->>'grantId'=e.grant_id);
 DELETE FROM milqa_login_proofs WHERE verified_at<=now()-interval '1 minute';
 DELETE FROM milqa_session_proofs WHERE verified_at<=now()-interval '1 hour';
 DELETE FROM sessions WHERE expires_at<=now() OR revoked_at IS NOT NULL
  OR (kind='pc' AND (last_seen_at<=now()-interval '2 hours' OR created_at<=now()-interval '12 hours'));
 DELETE FROM staff_sessions WHERE revoked_at IS NOT NULL OR created_at<=now()-interval '4 hours'
  OR auth_at<=now()-interval '4 hours' OR last_seen_at<=now()-interval '30 minutes';
 DELETE FROM oidc_store WHERE expires_at<=now();
 DELETE FROM webauthn_challenges WHERE expires_at<=now();
 DELETE FROM enrollment_transfers WHERE expires_at<=now();
 DELETE FROM device_enrollments WHERE expires_at<=now();
 DELETE FROM staff_exchanges WHERE expires_at<=now();
 DELETE FROM product_api_tokens WHERE expires_at<=now();
 DELETE FROM rate_limits WHERE reset_at<=now();
 DELETE FROM login_requests WHERE created_at<now()-interval '30 days'
  OR (product_id='milqa' AND expires_at<=now()-interval '10 minutes');
 DELETE FROM product_sessions WHERE created_at<now()-interval '30 days';
 DELETE FROM invitations i WHERE (expires_at<now()-interval '7 days'
  OR used_at<now()-interval '7 days' OR revoked_at<now()-interval '7 days')
  AND NOT EXISTS(SELECT 1 FROM enrollment_transfers t WHERE t.invitation_id=i.id);
 DELETE FROM mail_outbox WHERE created_at<now()-interval '7 days';
 -- Publication permission uses the last invalidating contract event ID. Preserve that ID,
 -- but remove old personal details; never reset the epoch and revive previously queued posts.
 WITH required_epochs AS (
  SELECT max(id) id FROM audit_logs
  WHERE action IN ('staff.subscription_state','staff.subscription_updated') AND (
   before_value IS NULL OR before_value='null'::jsonb OR before_value->>'status'<>'active'
   OR after_value->>'status'<>'active'
   OR (before_value->>'ends_on')::date<(created_at AT TIME ZONE 'Asia/Tokyo')::date
   OR after_value->>'starts_on'>before_value->>'starts_on'
   OR (after_value->>'ends_on' IS NOT NULL AND (before_value->>'ends_on' IS NULL
    OR after_value->>'ends_on'<before_value->>'ends_on')))
  GROUP BY organization_id,product_id
 ) DELETE FROM audit_logs WHERE created_at<now()-interval '30 days'
  AND id NOT IN(SELECT id FROM required_epochs);
 UPDATE audit_logs SET user_id=NULL,target=NULL,ip=NULL,user_agent=NULL,before_value=NULL,after_value=NULL
 WHERE created_at<now()-interval '30 days' AND (user_id IS NOT NULL OR target IS NOT NULL
  OR ip IS NOT NULL OR user_agent IS NOT NULL OR before_value IS NOT NULL OR after_value IS NOT NULL);
END;
$retention$;
REVOKE ALL ON FUNCTION kagimo.purge_expired_auth_data() FROM PUBLIC;
-- Supabase has pg_cron; embedded verification databases do not.
DO $schedule$
DECLARE runtime_role text;
BEGIN
 FOR runtime_role IN SELECT rolname FROM pg_roles
  WHERE rolname IN ('anon','authenticated','service_role','kagimo_runtime') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION kagimo.purge_expired_auth_data() FROM %I',runtime_role);
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_cron') THEN
  PERFORM cron.schedule('kagimo-auth-data-retention','*/15 * * * *',
   'SELECT kagimo.purge_expired_auth_data();');
 END IF;
END;
$schedule$;
