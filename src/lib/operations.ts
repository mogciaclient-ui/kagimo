import {timingSafeEqual,createHash} from 'node:crypto';
import {query} from './db';
import {HttpError} from './core';
export function requireOperationsSecret(header:string|null,secret=process.env.CRON_SECRET){
 if(!secret||secret.length<43)throw new HttpError(503,'定期処理の設定が未完了です');
 const expected=createHash('sha256').update(`Bearer ${secret}`).digest(),received=createHash('sha256').update(header||'').digest();
 if(!timingSafeEqual(expected,received))throw new HttpError(401,'認証が必要です');
}
export async function operationsStatus(){
 const [state,mail,webhooks]=await Promise.all([
  query("SELECT last_started_at,last_success_at,last_error_at,consecutive_failures,last_error_code,result FROM maintenance_state WHERE job='maintenance'"),
  query("SELECT count(*) FILTER(WHERE sent_at IS NULL AND delivery_status IN ('pending','sending'))::int AS pending,count(*) FILTER(WHERE acknowledged_at IS NULL AND (attempts>=10 OR delivery_status IN ('bounced','complained','failed','cancelled')))::int AS failed,MIN(created_at) FILTER(WHERE sent_at IS NULL AND delivery_status IN ('pending','sending')) AS oldest_pending,MIN(created_at) FILTER(WHERE provider_id IS NOT NULL AND delivered_at IS NULL AND delivery_status NOT IN ('bounced','complained','failed','canceled','cancelled')) AS oldest_unconfirmed FROM mail_outbox"),
  query("SELECT count(*) FILTER(WHERE delivered_at IS NULL)::int AS pending,count(*) FILTER(WHERE delivered_at IS NULL AND attempts>=12)::int AS failed,MIN(created_at) FILTER(WHERE delivered_at IS NULL) AS oldest_pending FROM webhook_outbox")]);
 const job=state.rows[0]||null,m=mail.rows[0],w=webhooks.rows[0],now=Date.now();
 const fresh=job?.last_success_at&&now-new Date(job.last_success_at).getTime()<10*60000;
 const stalled=(v:unknown,minutes:number)=>v&&now-new Date(v as string).getTime()>minutes*60000;
 return {ready:Boolean(fresh&&!job?.consecutive_failures&&!m.failed&&!w.failed&&!stalled(m.oldest_pending,15)&&!stalled(m.oldest_unconfirmed,30)&&!stalled(w.oldest_pending,15)),maintenance:job,mail:m,webhooks:w};
}
