import type {IncomingMessage,ServerResponse} from 'node:http';
import {selectedSignalCompany,bindSignalCompanyGrant} from './signal-company';
import {signalAccess} from './signal-access';
import {createProvider} from './oidc';
import {hash,origin,secure} from './core';
import {signInteraction,readInteraction} from './interaction';
import {query} from './db';
import {externalClient,externalAccess} from './external-access';
import {optionalUpmoClient,upmoAccess,upmoSession,UPMO_ACR,UPMO_AMR} from './upmo-identity';
import {optionalMilqaClient,milqaAccess,milqaSession,MILQA_ACR,MILQA_AMR} from './milqa-identity';
let provider:ReturnType<typeof createProvider>|undefined;
export async function handleIdentity(req:IncomingMessage,res:ServerResponse){
 const url=new URL(req.url||'/',origin);
 const aliases:Record<string,string>={'/authorize':'/oidc/auth','/token':'/oidc/token','/userinfo':'/oidc/me','/jwks':'/oidc/jwks','/logout':'/oidc/session/end'};
 if(aliases[url.pathname]){url.pathname=aliases[url.pathname];req.url=url.pathname+url.search;}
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
   const loginURL=new URL(details.params.client_id===optionalMilqaClient()?.client_id?'/login?product=milqa':'/login',origin);if(details.params.display==='popup')loginURL.searchParams.set('pc','1');const loginLocation=loginURL.pathname+loginURL.search;
   const jar=Object.fromEntries((req.headers.cookie||'').split(';').map(c=>{const i=c.indexOf('=');return [c.slice(0,i).trim(),decodeURIComponent(c.slice(i+1))];}));
   if(url.pathname===`/interaction/${uid}/finish`) {
    if(req.method!=='GET'||readInteraction(jar.kg_interaction)!==uid){res.writeHead(403);res.end('Invalid interaction');return true;}
    const milqa=optionalMilqaClient();
    const upmo=optionalUpmoClient();
    const isUpmo=Boolean(upmo&&details.params.client_id===upmo.client_id);
    const isMilqa=Boolean(milqa&&details.params.client_id===milqa.client_id);
    const external=await externalClient(String(details.params.client_id));
    if(String(details.params.client_id).startsWith('kg-')&&!external){res.writeHead(403);res.end('このサービスは停止中です');return true;}
    const s=isUpmo?await upmoSession(jar.kg_session||'',uid):isMilqa?await milqaSession(jar.kg_session||'',uid):(await query(`SELECT s.* FROM sessions s JOIN users u ON u.id=s.user_id JOIN credentials c ON c.id=s.credential_id
     WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND s.auth_at>now()-interval '60 seconds'
     AND c.revoked_at IS NULL AND u.status='active'`,[hash(jar.kg_session||'')])).rows[0];
    if(!s){res.writeHead(303,{Location:loginLocation});res.end();return true;}
    let externalRows=external?await externalAccess(s.user_id,external.client_id):[];
    if(external){const proof=(await query(`SELECT 1 FROM external_session_proofs WHERE session_id=$1 AND interaction_uid=$2 AND via_qr AND verified_at>now()-interval '60 seconds'`,[s.id,uid])).rowCount;externalRows=externalRows.filter(row=>row.auth_policy==='all'||s.kind==='mobile'||proof);const selected=url.searchParams.get('contract');if(selected)externalRows=externalRows.filter(row=>row.contract_id===selected);
     if(externalRows.length>1){const escape=(v:string)=>v.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end('<!doctype html><html lang="ja"><meta name="viewport" content="width=device-width, initial-scale=1"><title>会社を選択</title><h1>利用する会社を選んでください</h1>'+externalRows.map(row=>`<p><a href="/interaction/${encodeURIComponent(uid)}/finish?contract=${encodeURIComponent(row.contract_id)}">${escape(row.org_name)}</a></p>`).join('')+'</html>');return true;}
    }
    if(external?externalRows.length!==1:isUpmo?!await upmoAccess(s.user_id,undefined,s.via_qr||s.kind==='mobile'):isMilqa?!await milqaAccess(s.user_id,undefined,s.via_qr||s.kind==='mobile'):!await signalAccess(s.user_id)){res.writeHead(403);res.end(external?'このサービスを使う権限がありません':isUpmo?'No upmo access':isMilqa?'No milqa access':'No Signal access');return true;}
    const isSignal=!external&&!isUpmo&&!isMilqa;
    let signalOrganization;
    if(isSignal){
     const access=await signalAccess(s.user_id);
     if(!access){res.writeHead(403);res.end('No Signal access');return true;}
     signalOrganization=await selectedSignalCompany(uid,s.user_id,s.id,access.organizations);
     if(!signalOrganization){
      res.setHeader('Cache-Control','no-store');
      if(req.headers.accept==='application/json'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({status:'selection_required',organizations:access.organizations.map(o=>({id:o.id,name:o.name}))}));}
      else{res.writeHead(303,{Location:'/login/company'});res.end();}return true;
     }
    }
    // Every Signal login gets its own company-bound grant, including repeat logins.
    const grant=new provider.Grant({accountId:s.user_id,clientId:String(details.params.client_id)});
    grant.addOIDCScope(String(details.params.scope||'openid'));
    if(isMilqa)grant.addOIDCClaims(['milqa','role']);
    const grantId=await grant.save();
    if(isSignal)await bindSignalCompanyGrant(grantId,s.user_id,signalOrganization!.id);
    if(external){await query('INSERT INTO external_grants(grant_id,client_id,contract_id,user_id,session_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(grant_id) DO NOTHING',[grantId,external.client_id,externalRows[0].contract_id,s.user_id,s.id]);await query("INSERT INTO audit_logs(action,user_id,organization_id,product_id,target) VALUES('staff.external_login',$1,$2,$3,$4)",[s.user_id,externalRows[0].org_id,external.product_id,grantId]);}
    if(isUpmo){
     await query('INSERT INTO upmo_oidc_grants(grant_id,session_id,verified_at) VALUES($1,$2,$3)',[grantId,s.id,s.verified_at]);
     await query("INSERT INTO audit_logs(action,user_id,target,product_id) VALUES('upmo.oidc_authorized',$1,$2,'upmo')",[s.user_id,grantId]);
    }
    if(isMilqa){
     await query('INSERT INTO milqa_oidc_grants(grant_id,session_id,verified_at) VALUES($1,$2,$3)',[grantId,s.id,s.verified_at]);
     await query("INSERT INTO audit_logs(action,user_id,target,product_id) VALUES('milqa.oidc_authorized',$1,$2,'milqa')",[s.user_id,grantId]);
    }
    await provider.interactionFinished(req,res,{login:{accountId:s.user_id,remember:false,ts:Math.floor(new Date(isUpmo||isMilqa?s.verified_at:s.auth_at).getTime()/1000),...(isUpmo?{acr:UPMO_ACR,amr:UPMO_AMR}:isMilqa?{acr:MILQA_ACR,amr:MILQA_AMR}:{})},consent:{grantId}},{mergeWithLastSubmission:false});return true;
   }
   if(url.pathname!==`/interaction/${uid}`){res.writeHead(404);res.end();return true;}
   res.setHeader('Set-Cookie',`kg_interaction=${signInteraction(uid)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure?'; Secure':''}`);
   res.writeHead(303,{Location:loginLocation});res.end();return true;
  }
 return false;
}
