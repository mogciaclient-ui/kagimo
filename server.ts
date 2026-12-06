import {contractAllowed} from './src/lib/contracts';
import {isPublicPage} from './src/lib/public-pages';
import {createServer} from 'node:http';
import next from 'next';
import {createProvider} from './src/lib/oidc';
import {hash,origin,secure,rpID} from './src/lib/core';
import {signInteraction,readInteraction} from './src/lib/interaction';
import {query} from './src/lib/db';
const dev=process.env.NODE_ENV!=='production';
if(!dev){for(const name of ['DATABASE_URL','RESEND_API_KEY','OIDC_JWKS','OIDC_COOKIE_KEYS','SIGNAL_REDIRECT_URI'])if(!process.env[name])throw new Error(`${name} is required in production`);}
if(!dev&&(!secure||!['https://kagimo.app','https://www.kagimo.app'].includes(origin)||rpID!=='kagimo.app'))throw new Error('Production requires a kagimo.app HTTPS origin and RP_ID=kagimo.app');
const port=Number(process.env.PORT||3000);const app=next({dev,hostname:'0.0.0.0',port});
await app.prepare();
const provider=createProvider(origin);
if(!provider)console.warn('OIDC is disabled: configure OIDC_JWKS, OIDC_COOKIE_KEYS and SIGNAL_REDIRECT_URI.');
const oidcHandler=provider?.callback();const nextHandler=app.getRequestHandler();
createServer(async(req,res)=>{
 try{
  const url=new URL(req.url||'/',origin);
  if(req.headers.host===(process.env.ADMIN_ORIGIN?new URL(process.env.ADMIN_ORIGIN).host:'admin.kagimo.app')||!isPublicPage(url.pathname)&&!['/robots.txt','/sitemap.xml'].includes(url.pathname))res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
  // These endpoints use the standard provider directly; Next.js handles the product UI and APIs.
  if(url.pathname.startsWith('/oidc/')||url.pathname.startsWith('/.well-known/')) {
   if(!oidcHandler){res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'OIDC is not configured'}));return;}
   await oidcHandler(req,res);return;
  }
  if(url.pathname.startsWith('/interaction/')) {
   if(!provider){res.writeHead(503);res.end('OIDC is not configured');return;}
   const details=await provider.interactionDetails(req,res);const uid=details.uid;
   const jar=Object.fromEntries((req.headers.cookie||'').split(';').map(c=>{const i=c.indexOf('=');return [c.slice(0,i).trim(),decodeURIComponent(c.slice(i+1))];}));
   if(url.pathname===`/interaction/${uid}/finish`) {
    if(req.method!=='GET'||readInteraction(jar.kg_interaction)!==uid){res.writeHead(403);res.end('Invalid interaction');return;}
    const s=(await query(`SELECT s.* FROM sessions s JOIN users u ON u.id=s.user_id JOIN credentials c ON c.id=s.credential_id
     WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND s.auth_at>now()-interval '60 seconds'
     AND c.revoked_at IS NULL AND u.status='active'`,[hash(jar.kg_session||'')])).rows[0];
    if(!s){res.writeHead(303,{Location:'/login'});res.end();return;}
    const role=(await query(`SELECT 1 FROM memberships m JOIN organizations o ON o.id=m.organization_id JOIN product_roles p ON p.membership_id=m.id
     WHERE m.user_id=$1 AND m.status='active' AND o.status='active' AND p.product='signal'`,[s.user_id])).rowCount;
    if(!role||!await contractAllowed(s.user_id,'signal')){res.writeHead(403);res.end('No Signal access');return;}
    let grant=details.grantId?await provider.Grant.find(details.grantId):undefined;
    if(!grant)grant=new provider.Grant({accountId:s.user_id,clientId:String(details.params.client_id)});
    grant.addOIDCScope(String(details.params.scope||'openid'));
    const grantId=await grant.save();
    await provider.interactionFinished(req,res,{login:{accountId:s.user_id,remember:false,ts:Math.floor(new Date(s.auth_at).getTime()/1000)},consent:{grantId}},{mergeWithLastSubmission:false});return;
   }
   if(url.pathname!==`/interaction/${uid}`){res.writeHead(404);res.end();return;}
   res.setHeader('Set-Cookie',`kg_interaction=${signInteraction(uid)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure?'; Secure':''}`);
   res.writeHead(303,{Location:'/login'});res.end();return;
  }
  await nextHandler(req,res);
 }catch(error){console.error('Request failed',error instanceof Error?error.name:'unknown');if(!res.headersSent)res.writeHead(500,{'Content-Type':'text/plain'});res.end('要求を処理できませんでした。ログインをやり直してください。');}
}).listen(port,'0.0.0.0',()=>console.log(`kagimo. listening on ${origin}`));
