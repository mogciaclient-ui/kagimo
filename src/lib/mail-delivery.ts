import type {PoolClient} from 'pg';
export type OutboundMail={id:string;recipient:string;subject:string;html:string};
export function mailError(code:number,body:unknown){
 const data=body&&typeof body==='object'?body as Record<string,unknown>:{};
 if(typeof data.message==='string'&&/domain.*not verified|domain is not verified/i.test(data.message))return 'domain_unverified';
 if(code===401)return 'invalid_api_key';if(code===403)return 'permission_denied';if(code===429)return 'rate_limited';return code>=500?'provider_unavailable':'provider_rejected';
}
async function provider(path:string,init:RequestInit,fetcher:typeof fetch){
 if(!process.env.RESEND_API_KEY)throw Error('mail_not_configured');
 const res=await fetcher(`https://api.resend.com${path}`,{...init,headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,'Content-Type':'application/json',...init.headers},redirect:'error',signal:AbortSignal.timeout(5000)});
 const data=await res.json().catch(()=>null);if(!res.ok)throw Error(mailError(res.status,data));return data;
}
export async function sendOutbound(mail:OutboundMail,fetcher:typeof fetch=fetch):Promise<string>{
 const data=await provider('/emails',{method:'POST',headers:{'Idempotency-Key':mail.id},body:JSON.stringify({from:process.env.MAIL_FROM||'kagimo. <noreply@kagimo.app>',to:mail.recipient,subject:mail.subject,html:mail.html})},fetcher);
 if(!data||typeof data.id!=='string'||!/^[\w-]{1,128}$/.test(data.id))throw Error('provider_invalid_response');return data.id;
}
export const safeMailError=(e:unknown)=>e instanceof Error&&['mail_not_configured','domain_unverified','invalid_api_key','permission_denied','rate_limited','provider_unavailable','provider_rejected','provider_invalid_response'].includes(e.message)?e.message:'delivery_failed';
export async function deliverQueuedMail(db:Pick<PoolClient,'query'>,mail:OutboundMail,send=sendOutbound,cancelOnFailure=false){
 try{
  const id=await send(mail);await db.query("UPDATE mail_outbox SET provider_id=$2,sent_at=now(),delivery_status='accepted',last_error_code=NULL,attempts=attempts+1 WHERE id=$1",[mail.id,id]);return true;
 }catch(e){await db.query("UPDATE mail_outbox SET delivery_status=$3,last_error_code=$2,attempts=attempts+1,next_attempt_at=now()+make_interval(secs=>LEAST(3600,30*power(2,LEAST(attempts,7)))::int) WHERE id=$1",[mail.id,safeMailError(e),cancelOnFailure?'cancelled':'pending']);return false;}
}
export async function checkMailDelivery(db:Pick<PoolClient,'query'>,id:string,providerId:string,fetcher:typeof fetch=fetch){
 try{
  const data=await provider(`/emails/${encodeURIComponent(providerId)}`,{method:'GET',cache:'no-store'},fetcher);
  const event=data?.last_event;
  if(!['sent','queued','scheduled','delivered','opened','clicked','bounced','complained','failed','delivery_delayed','canceled'].includes(event))throw Error('provider_invalid_response');
  const delivered=['delivered','opened','clicked'].includes(event);
  await db.query("UPDATE mail_outbox SET delivery_status=$2,last_checked_at=now(),delivered_at=CASE WHEN $3 THEN COALESCE(delivered_at,now()) ELSE delivered_at END,last_error_code=CASE WHEN $2 IN ('bounced','complained','failed') THEN $2 ELSE NULL END WHERE id=$1",[id,event,delivered]);
 }catch(e){await db.query('UPDATE mail_outbox SET last_checked_at=now(),last_error_code=$2 WHERE id=$1',[id,safeMailError(e)]);}
}
