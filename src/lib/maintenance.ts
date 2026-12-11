import {dispatchLogoutJobs} from './backchannel-logout';
import type {Pool} from 'pg';
import {getPool} from './db';
import {dispatchWebhooks} from './webhook-delivery';
import {checkMailDelivery,deliverQueuedMail,sendOutbound,type OutboundMail} from './mail-delivery';
export async function runMaintenance(pool:Pick<Pool,'connect'>|undefined=undefined,send:(mail:OutboundMail)=>Promise<string>=sendOutbound,check=checkMailDelivery){
 const db=await (pool||await getPool()).connect();let locked=false,runId:string|undefined;
 const result={status:'completed',mailSent:0,mailFailed:0,mailChecked:0};const deadline=Date.now()+40000;
 try{
  locked=process.env.LOCAL_DATABASE==='embedded'||Boolean((await db.query('SELECT pg_try_advisory_lock(487001,1) AS acquired')).rows[0].acquired);
  if(!locked)return {...result,status:'skipped'};
  if(process.env.LOCAL_DATABASE!=='embedded')await db.query("SET idle_session_timeout='90s'; SET statement_timeout='8s'");
  runId=(await db.query('INSERT INTO maintenance_runs DEFAULT VALUES RETURNING id')).rows[0].id;
  await db.query("INSERT INTO maintenance_state(job,last_started_at) VALUES('maintenance',now()) ON CONFLICT(job) DO UPDATE SET last_started_at=now()");
  await db.query(`WITH expired AS (UPDATE login_requests SET status='expired' WHERE (status IN ('pending','scanned') AND expires_at<=now()) OR (status='approved' AND approved_at<=now()-interval '30 seconds') RETURNING id,user_id) INSERT INTO audit_logs(action,target,user_id) SELECT 'login.expired',id::text,user_id FROM expired`);
  for(const sql of ["DELETE FROM login_requests WHERE created_at<now()-interval '30 days'",'DELETE FROM webauthn_challenges WHERE expires_at<now()','DELETE FROM rate_limits WHERE reset_at<now()','DELETE FROM oidc_store WHERE expires_at<now()','DELETE FROM enrollment_transfers WHERE expires_at<now()','DELETE FROM device_enrollments WHERE expires_at<now()','DELETE FROM staff_exchanges WHERE expires_at<now()','DELETE FROM product_api_tokens WHERE expires_at<now()',"DELETE FROM staff_sessions WHERE created_at<now()-interval '30 days'","DELETE FROM maintenance_runs WHERE started_at<now()-interval '30 days'"])await db.query(sql);
  await db.query("UPDATE mail_outbox SET delivery_status='failed',attempts=10,last_error_code='send_interrupted' WHERE delivery_status='sending' AND created_at<now()-interval '5 minutes'");
  await db.query("DELETE FROM usage_snapshots WHERE received_at<now()-interval '5 minutes'");
  await dispatchWebhooks(db);
  if((await db.query("SELECT to_regclass('logout_jobs') AS table_name")).rows[0]?.table_name)await dispatchLogoutJobs(db as any);
  const rows=(await db.query("SELECT id,recipient,subject,html FROM mail_outbox WHERE sent_at IS NULL AND attempts<10 AND delivery_status='pending' AND next_attempt_at<=now() ORDER BY created_at LIMIT 5")).rows;
  for(const mail of rows){if(Date.now()>deadline)break;if(await deliverQueuedMail(db,mail,send))result.mailSent++;else result.mailFailed++;}
  const sent=(await db.query("SELECT id,provider_id FROM mail_outbox WHERE provider_id IS NOT NULL AND delivered_at IS NULL AND delivery_status NOT IN ('bounced','complained','failed','canceled') AND (last_checked_at IS NULL OR last_checked_at<now()-interval '5 minutes') AND created_at>now()-interval '7 days' ORDER BY last_checked_at NULLS FIRST LIMIT 3")).rows;
  for(const mail of sent){if(Date.now()>deadline)break;await check(db,mail.id,mail.provider_id);result.mailChecked++;}
  await db.query("UPDATE maintenance_state SET last_success_at=now(),consecutive_failures=0,last_error_code=NULL,result=$1 WHERE job='maintenance'",[JSON.stringify(result)]);
  await db.query("UPDATE maintenance_runs SET status='completed',finished_at=now(),result=$2 WHERE id=$1",[runId,JSON.stringify(result)]);
  return result;
 }catch{
  if(runId)await db.query("UPDATE maintenance_runs SET status='failed',finished_at=now(),error_code='maintenance_failed' WHERE id=$1",[runId]).catch(()=>{});
  if(locked)await db.query("INSERT INTO maintenance_state(job,last_error_at,consecutive_failures,last_error_code) VALUES('maintenance',now(),1,'maintenance_failed') ON CONFLICT(job) DO UPDATE SET last_error_at=now(),consecutive_failures=maintenance_state.consecutive_failures+1,last_error_code='maintenance_failed'").catch(()=>{});
  throw Error('maintenance_failed');
 }finally{
  if(locked&&process.env.LOCAL_DATABASE!=='embedded'){await db.query('SELECT pg_advisory_unlock(487001,1)').catch(()=>{});await db.query('RESET idle_session_timeout; RESET statement_timeout').catch(()=>{});}
  db.release();
 }
}
