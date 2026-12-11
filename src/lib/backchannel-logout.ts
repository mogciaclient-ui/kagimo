import {SignJWT,importJWK} from 'jose';
import {randomUUID} from 'node:crypto';
import {query} from './db';
import {origin} from './core';
import {outboundURL} from './integration-security';
// Durable outbox: deletion of access is immediate; remote notification retries independently.
export async function dispatchLogoutJobs(db:{query:typeof query}={query},fetcher:typeof fetch=fetch){
 const jobs=(await db.query('SELECT * FROM logout_jobs WHERE delivered_at IS NULL AND attempts<10 AND next_attempt_at<=now() ORDER BY created_at LIMIT 10')).rows;
 if(!jobs.length)return;
 const keys=JSON.parse(process.env.OIDC_JWKS||'{"keys":[]}').keys;
 const jwk=keys.find((k:any)=>k.d&&k.kid&&k.alg==='RS256');if(!jwk)throw Error('Logout signing key not configured');
 const key=await importJWK(jwk,'RS256');
 for(const job of jobs){
  try{
   const token=await new SignJWT({events:{'http://schemas.openid.net/event/backchannel-logout':{}}}).setProtectedHeader({alg:'RS256',kid:jwk.kid,typ:'JWT'}).setIssuer(origin).setAudience(job.client_id).setSubject(job.user_id).setIssuedAt().setJti(randomUUID()).setExpirationTime('2m').sign(key);
   const response=await fetcher(outboundURL(job.logout_uri),{method:'POST',redirect:'error',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({logout_token:token}),signal:AbortSignal.timeout(5000)});
   if(!response.ok)throw Error('Remote logout rejected');
   await db.query('UPDATE logout_jobs SET delivered_at=now(),attempts=attempts+1,last_error=NULL WHERE id=$1',[job.id]);
  }catch{await db.query("UPDATE logout_jobs SET attempts=attempts+1,next_attempt_at=now()+interval '1 minute'*power(2,LEAST(attempts,8)),last_error='通知先に接続できません' WHERE id=$1",[job.id]);}
 }
}
