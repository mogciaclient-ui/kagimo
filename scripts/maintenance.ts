import {dispatchWebhooks} from '../src/lib/webhook-delivery';
import {Resend} from 'resend';
import {closeDatabase,getPool} from '../src/lib/db';
// Session-scoped lock also covers separate Scheduler executions and manual runs.
const lockClient=await (await getPool()).connect();
const query=lockClient.query.bind(lockClient);
const embedded=process.env.LOCAL_DATABASE==='embedded';
try {
 const lock=embedded?{rows:[{acquired:true}]}:await lockClient.query('SELECT pg_try_advisory_lock(487001,1) AS acquired');
 if(!lock.rows[0].acquired){console.log('Maintenance already running; skipped');}
 else {
 try {
await query(`WITH expired AS (UPDATE login_requests SET status='expired' WHERE
 (status IN ('pending','scanned') AND expires_at<=now()) OR (status='approved' AND approved_at<=now()-interval '30 seconds') RETURNING id,user_id)
 INSERT INTO audit_logs(action,target,user_id) SELECT 'login.expired',id::text,user_id FROM expired`);
await query(`DELETE FROM login_requests WHERE created_at<now()-interval '30 days'`);
await query('DELETE FROM webauthn_challenges WHERE expires_at<now()');
await query('DELETE FROM rate_limits WHERE reset_at<now()');
await query('DELETE FROM oidc_store WHERE expires_at<now()');
await query('DELETE FROM enrollment_transfers WHERE expires_at<now()');
await query('DELETE FROM device_enrollments WHERE expires_at<now()');
await query('DELETE FROM staff_exchanges WHERE expires_at<now()');
await query('DELETE FROM product_api_tokens WHERE expires_at<now()');
await query("DELETE FROM staff_sessions WHERE created_at<now()-interval '30 days'");
await dispatchWebhooks(lockClient);
if(process.env.RESEND_API_KEY){
 const resend=new Resend(process.env.RESEND_API_KEY);
 // The advisory lock covers mail delivery across concurrent job executions.
 const {rows}=await query('SELECT * FROM mail_outbox WHERE sent_at IS NULL AND attempts<10 ORDER BY created_at LIMIT 50');
 for(const mail of rows){const {error}=await resend.emails.send({from:process.env.MAIL_FROM||'kagimo. <noreply@kagimo.app>',to:mail.recipient,subject:mail.subject,html:mail.html},{idempotencyKey:mail.id});
  await query('UPDATE mail_outbox SET attempts=attempts+1,sent_at=CASE WHEN $2 THEN now() ELSE NULL END WHERE id=$1',[mail.id,!error]);}
}
console.log('Maintenance complete.');
 } finally { if(!embedded)await lockClient.query('SELECT pg_advisory_unlock(487001,1)'); }
 }
} finally { lockClient.release();await closeDatabase(); }
