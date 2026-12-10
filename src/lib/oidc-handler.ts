import type {IncomingMessage,ServerResponse} from 'node:http';
import {signalAccess} from './signal-access';
import {createProvider} from './oidc';
import {hash,origin,secure} from './core';
import {signInteraction,readInteraction} from './interaction';
import {query} from './db';
import {optionalMilqaClient,milqaAccess,milqaSession,MILQA_ACR,MILQA_AMR} from './milqa-identity';
let provider:ReturnType<typeof createProvider>|undefined;
export async function handleIdentity(req:IncomingMessage,res:ServerResponse){
 const url=new URL(req.url||'/',origin);
 if(!['/oidc/','/.well-known/','/interaction/'].some(prefix=>url.pathname.startsWith(prefix)))return false;
 if(process.env.NODE_ENV==='production'&&process.env.OIDC_ENABLED!=='1'){res.writeHead(503);res.end('OIDC is disabled');return true;}
 provider??=createProvider(origin);
 const oidcHandler=provider?.callback();
 res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
  // These endpoints use the standard provider directly; Next.js handles the product UI and APIs.
  if(url.pathname.startsWith('/oidc/')||url.pathname.startsWith('/.well-known/')) {
   if(!oidcHandler){res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'OIDC is not configured'}));return true;}
   await oidcHandler(req,res);return true;
  }
  if(url.pathname.startsWith('/interaction/')) {
   if(!provider){res.writeHead(503);res.end('OIDC is not configured');return true;}
   const details=await provider.interactionDetails(req,res);const uid=details.uid;
   const loginLocation=details.params.client_id===optionalMilqaClient()?.client_id?'/login?product=milqa':'/login';
   const jar=Object.fromEntries((req.headers.cookie||'').split(';').map(c=>{const i=c.indexOf('=');return [c.slice(0,i).trim(),decodeURIComponent(c.slice(i+1))];}));
   if(url.pathname===`/interaction/${uid}/finish`) {
    if(req.method!=='GET'||readInteraction(jar.kg_interaction)!==uid){res.writeHead(403);res.end('Invalid interaction');return true;}
    const milqa=optionalMilqaClient();
    const isMilqa=Boolean(milqa&&details.params.client_id===milqa.client_id);
    const s=isMilqa?await milqaSession(jar.kg_session||'',uid):(await query(`SELECT s.* FROM sessions s JOIN users u ON u.id=s.user_id JOIN credentials c ON c.id=s.credential_id
     WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND s.auth_at>now()-interval '60 seconds'
     AND c.revoked_at IS NULL AND u.status='active'`,[hash(jar.kg_session||'')])).rows[0];
    if(!s){res.writeHead(303,{Location:loginLocation});res.end();return true;}
    if(isMilqa?!await milqaAccess(s.user_id,undefined,s.via_qr||s.kind==='mobile'):!await signalAccess(s.user_id)){res.writeHead(403);res.end(isMilqa?'No milqa access':'No Signal access');return true;}
    let grant=!isMilqa&&details.grantId?await provider.Grant.find(details.grantId):undefined;
    if(!grant)grant=new provider.Grant({accountId:s.user_id,clientId:String(details.params.client_id)});
    grant.addOIDCScope(String(details.params.scope||'openid'));
    if(isMilqa)grant.addOIDCClaims(['milqa','role']);
    const grantId=await grant.save();
    if(isMilqa){
     await query('INSERT INTO milqa_oidc_grants(grant_id,session_id,verified_at) VALUES($1,$2,$3)',[grantId,s.id,s.verified_at]);
     await query("INSERT INTO audit_logs(action,user_id,target,product_id) VALUES('milqa.oidc_authorized',$1,$2,'milqa')",[s.user_id,grantId]);
    }
    await provider.interactionFinished(req,res,{login:{accountId:s.user_id,remember:false,ts:Math.floor(new Date(isMilqa?s.verified_at:s.auth_at).getTime()/1000),...(isMilqa?{acr:MILQA_ACR,amr:MILQA_AMR}:{})},consent:{grantId}},{mergeWithLastSubmission:false});return true;
   }
   if(url.pathname!==`/interaction/${uid}`){res.writeHead(404);res.end();return true;}
   res.setHeader('Set-Cookie',`kg_interaction=${signInteraction(uid)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure?'; Secure':''}`);
   res.writeHead(303,{Location:loginLocation});res.end();return true;
  }
 return false;
}
