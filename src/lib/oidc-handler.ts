import type {IncomingMessage,ServerResponse} from 'node:http';
import {contractAllowed} from './contracts';
import {createProvider} from './oidc';
import {hash,origin,secure} from './core';
import {signInteraction,readInteraction} from './interaction';
import {query} from './db';
import {signalLoginAuthorized} from './signal-login-policy';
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
   const jar=Object.fromEntries((req.headers.cookie||'').split(';').map(c=>{const i=c.indexOf('=');return [c.slice(0,i).trim(),decodeURIComponent(c.slice(i+1))];}));
   if(url.pathname===`/interaction/${uid}/finish`) {
    if(req.method!=='GET'||readInteraction(jar.kg_interaction)!==uid){res.writeHead(403);res.end('Invalid interaction');return true;}
    const s=(await query(`SELECT s.* FROM sessions s JOIN users u ON u.id=s.user_id JOIN credentials c ON c.id=s.credential_id
     WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND s.auth_at>now()-interval '60 seconds'
     AND c.revoked_at IS NULL AND u.status='active'`,[hash(jar.kg_session||'')])).rows[0];
    if(!s){res.writeHead(303,{Location:'/login'});res.end();return true;}
    const role=(await query(`SELECT 1 FROM memberships m JOIN organizations o ON o.id=m.organization_id JOIN product_roles p ON p.membership_id=m.id
     WHERE m.user_id=$1 AND m.status='active' AND o.status='active' AND p.product='signal'`,[s.user_id])).rowCount;
    if(!await signalLoginAuthorized(s.user_id)||!role||!await contractAllowed(s.user_id,'signal')){res.writeHead(403);res.end('No Signal access');return true;}
    let grant=details.grantId?await provider.Grant.find(details.grantId):undefined;
    if(!grant)grant=new provider.Grant({accountId:s.user_id,clientId:String(details.params.client_id)});
    grant.addOIDCScope(String(details.params.scope||'openid'));
    const grantId=await grant.save();
    await provider.interactionFinished(req,res,{login:{accountId:s.user_id,remember:false,ts:Math.floor(new Date(s.auth_at).getTime()/1000)},consent:{grantId}},{mergeWithLastSubmission:false});return true;
   }
   if(url.pathname!==`/interaction/${uid}`){res.writeHead(404);res.end();return true;}
   res.setHeader('Set-Cookie',`kg_interaction=${signInteraction(uid)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure?'; Secure':''}`);
   res.writeHead(303,{Location:'/login'});res.end();return true;
  }
 return false;
}
