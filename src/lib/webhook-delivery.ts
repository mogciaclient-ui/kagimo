import {Resolver} from 'node:dns/promises';
import {request} from 'node:https';
import {isIP} from 'node:net';
import type {PoolClient} from 'pg';
import {getPool} from './db';
import {webhookSignature} from './contract-webhooks';
export function publicIPv4(ip:string){
 if(isIP(ip)!==4)return false;const [a,b,c]=ip.split('.').map(Number);
 return !(a===0||a===10||a===127||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&b===168||a===100&&b>=64&&b<=127||a===192&&b===0&&(c===0||c===2)||a===198&&(b===18||b===19)||a===198&&b===51&&c===100||a===203&&b===0&&c===113||a>=224);
}
export function webhookURL(value:string){
 const url=new URL(value);if(url.protocol!=='https:'||url.username||url.password||url.hash||url.search||url.port&&url.port!=='443'||url.hostname==='localhost'||url.hostname.endsWith('.local')||url.hostname.endsWith('.localhost')||isIP(url.hostname)&&!publicIPv4(url.hostname))throw new Error('Unsafe webhook URL');return url;
}
export async function sendWebhook(target:string,body:string,headers:Record<string,string>){
 const url=webhookURL(target),resolver=new Resolver();let addresses:string[];const deadline=setTimeout(()=>resolver.cancel(),2000);try{addresses=isIP(url.hostname)?[url.hostname]:await resolver.resolve4(url.hostname);}finally{clearTimeout(deadline);}
 if(!addresses.length||addresses.some(ip=>!publicIPv4(ip)))throw new Error('Unsafe webhook address');
 await new Promise<void>((resolve,reject)=>{
  // Resolve once and pin the socket to that address. Redirects are never followed.
  const req=request(url,{method:'POST',family:4,servername:url.hostname,lookup:(_host,_options,callback)=>callback(null,addresses[0],4),headers:{...headers,'content-type':'application/json','content-length':String(Buffer.byteLength(body))}},res=>{
   const ok=Boolean(res.statusCode&&res.statusCode>=200&&res.statusCode<300);res.destroy();if(ok)resolve();else reject(new Error('Webhook rejected'));
  });
  const timer=setTimeout(()=>req.destroy(new Error('Webhook timeout')),5000);req.once('close',()=>clearTimeout(timer));req.once('error',reject);req.end(body);
 });
}
export async function dispatchWebhooks(db:PoolClient,subscriptionId?:string,send=sendWebhook){
 for(let count=0;count<3;count++){
  await db.query('BEGIN');
  try{
   const row=(await db.query(`SELECT w.*,e.url,e.secret_env FROM webhook_outbox w JOIN product_webhooks e ON e.product_id=w.product_id AND e.enabled WHERE w.delivered_at IS NULL AND w.attempts<12 AND w.next_attempt_at<=now() AND ($1::uuid IS NULL OR w.subscription_id=$1) ORDER BY w.created_at FOR UPDATE OF w SKIP LOCKED LIMIT 1`,[subscriptionId||null])).rows[0];
   if(!row){await db.query('COMMIT');break;}
   let delivered=false;
   try{
    if(!/^WEBHOOK_SECRET_[A-Z0-9_]+$/.test(row.secret_env))throw new Error('Invalid secret reference');
    const key=process.env[row.secret_env];if(!key||key.length<43)throw new Error('Webhook key unavailable');
    const body=JSON.stringify({id:row.id,...row.payload}),timestamp=String(Math.floor(Date.now()/1000));
    await send(row.url,body,{'x-kagimo-event':row.id,'x-kagimo-timestamp':timestamp,'x-kagimo-signature':`v1=${webhookSignature(key,timestamp,row.id,body)}`,'idempotency-key':row.id});delivered=true;
   }catch{/* Never log a secret, destination response, or untrusted URL. */}
   await db.query(`UPDATE webhook_outbox SET attempts=attempts+1,delivered_at=CASE WHEN $2 THEN now() ELSE NULL END,last_error=CASE WHEN $2 THEN NULL ELSE 'delivery_failed' END,next_attempt_at=now()+make_interval(secs=>LEAST(3600,30*power(2,LEAST(attempts,7)))::int) WHERE id=$1`,[row.id,delivered]);
   await db.query('COMMIT');
  }catch(e){await db.query('ROLLBACK');throw e;}
 }
}
export async function flushWebhooks(subscriptionId:string){const client=await (await getPool()).connect();try{await dispatchWebhooks(client,subscriptionId);}finally{client.release();}}
