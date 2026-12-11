import {query} from './db';
import {hash} from './core';
export const MILQA_ACR='urn:kagimo:acr:webauthn-uv';
export const MILQA_AMR=['webauthn','user_verification'];
type DB={query:(sql:string,values?:unknown[])=>Promise<{rows:any[];rowCount:number|null}>};
const defaultDB={query};
export function milqaClient(env:NodeJS.ProcessEnv=process.env){
 if(env.MILQA_OIDC_ENABLED!=='1')return null;
 const clientId=env.MILQA_CLIENT_ID||'milqa';
 if(!/^milqa(?:-[a-z0-9-]{1,40})?$/.test(clientId)||clientId===(env.SIGNAL_CLIENT_ID||'signal'))throw Error('Invalid dedicated milqa client');
 const callback=new URL(env.MILQA_REDIRECT_URI||'');
 if(callback.username||callback.password||callback.search||callback.hash||callback.pathname!=='/api/auth/callback'||(callback.protocol!=='https:'&&!(env.NODE_ENV!=='production'&&callback.protocol==='http:'&&['localhost','127.0.0.1'].includes(callback.hostname))))throw Error('Invalid exact milqa callback');
 const redirects=[callback.href];
 // Explicit opt-in for the operator's local milqa UI. No arbitrary hosts or ports.
 if(env.MILQA_LOCAL_LOGIN_ENABLED==='1')redirects.push('http://127.0.0.1:3030/api/auth/callback');
 return {client_id:clientId,redirect_uris:[...new Set(redirects)],response_types:['code'] as const,grant_types:['authorization_code'] as const,token_endpoint_auth_method:'none' as const,application_type:'web' as const,scope:'openid profile email milqa'};
}
// A bad optional milqa setting must never take the existing Signal provider down.
export function optionalMilqaClient(env:NodeJS.ProcessEnv=process.env){
 try{return milqaClient(env);}catch{return null;}
}
// Lookup the provider-owned interaction. Never trust a browser-supplied product/client/callback.
export async function milqaInteraction(uid:string|null|undefined,db:DB=defaultDB,env:NodeJS.ProcessEnv=process.env){
 const client=optionalMilqaClient(env);if(!uid||!client)return null;
 const row=(await db.query("SELECT payload FROM oidc_store WHERE model='Interaction' AND id=$1 AND expires_at>now()",[uid])).rows[0];
 const params=row?.payload?.params;
 if(params?.client_id!==client.client_id||!client.redirect_uris.includes(params.redirect_uri))return null;
 return {uid,clientId:client.client_id,product:'milqa' as const,redirect:params.redirect_uri as string};
}
export async function milqaAccess(subject:string,db:DB=defaultDB,allowMobileOnly=true){
 const user=(await db.query("SELECT id,name,email FROM users WHERE id=$1 AND status='active'",[subject])).rows[0];if(!user)return null;
 // Platform staff and Signal owner are never an implicit company membership.
 const suspended=(await db.query("SELECT 1 FROM staff WHERE user_id=$1 AND status<>'active'",[subject])).rowCount;if(suspended)return null;
 const {rows}=await db.query(`SELECT o.id,o.name,p.role FROM memberships m JOIN organizations o ON o.id=m.organization_id
 JOIN product_roles p ON p.membership_id=m.id AND p.product='milqa'
 WHERE m.user_id=$1 AND m.status='active' AND o.status='active' AND (o.auth_policy='all' OR $2) AND EXISTS(
 SELECT 1 FROM subscriptions s WHERE s.organization_id=o.id AND s.product_id='milqa' AND s.status IN ('active','trial')
 AND s.starts_on<=(now() AT TIME ZONE 'Asia/Tokyo')::date AND (s.ends_on IS NULL OR s.ends_on>=(now() AT TIME ZONE 'Asia/Tokyo')::date)) ORDER BY o.id`,[subject,allowMobileOnly]);
 if(!rows.length)return null;
 return {user,organizations:rows as {id:string;name:string;role:'owner'|'editor'|'approver'|'viewer'}[]};
}
// Called only after verifyAuthenticationResponse(requireUserVerification:true), never registration or cookie reuse.
export async function bindMilqaSession(token:string,uid:string,verifiedAt:Date,db:DB=defaultDB,viaQR=false){
 const result=await db.query(`INSERT INTO milqa_session_proofs(session_id,interaction_uid,verified_at,via_qr)
 SELECT id,$2,$3,$4 FROM sessions WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now()
 AND $3::timestamptz>now()-interval '60 seconds' AND $3::timestamptz<=now()
 RETURNING session_id`,[hash(token),uid,verifiedAt,viaQR]);
 if(!result.rowCount)throw Error('No fresh verified milqa ceremony');
}
export async function milqaSession(token:string,uid:string,db:DB=defaultDB){
 return (await db.query(`SELECT s.id,s.user_id,p.verified_at,p.via_qr,s.kind FROM sessions s JOIN milqa_session_proofs p ON p.session_id=s.id
 JOIN credentials c ON c.id=s.credential_id AND c.user_id=s.user_id JOIN users u ON u.id=s.user_id
 WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND c.revoked_at IS NULL AND u.status='active'
 AND p.interaction_uid=$2 AND p.verified_at>now()-interval '60 seconds' AND p.verified_at<=now()`,[hash(token),uid])).rows[0]||null;
}
export async function milqaClaims(subject:string,grantId:string|undefined,db:DB=defaultDB){
 if(!grantId)return null;
 const proof=(await db.query(`UPDATE milqa_oidc_grants g SET last_seen_at=now() FROM sessions s JOIN milqa_session_proofs p ON p.session_id=s.id
 JOIN credentials c ON c.id=s.credential_id AND c.user_id=s.user_id JOIN users u ON u.id=s.user_id
 WHERE g.session_id=s.id AND g.grant_id=$1 AND s.user_id=$2 AND s.revoked_at IS NULL AND s.expires_at>now() AND c.revoked_at IS NULL AND u.status='active'
 AND g.verified_at>now()-interval '1 hour' AND g.verified_at<=now()
 AND g.last_seen_at>now()-interval '30 minutes' AND g.last_seen_at<=now()
 RETURNING g.verified_at,p.via_qr,s.kind`,[grantId,subject])).rows[0];
 if(!proof)return null;
 const access=await milqaAccess(subject,db,proof.via_qr||proof.kind==='mobile');if(!access)return null;
 return {sub:access.user.id,role:'authenticated',name:access.user.name,email:access.user.email,email_verified:true,milqa:{version:1,client_id:process.env.MILQA_CLIENT_ID||'milqa',organizations:access.organizations,assurance:{acr:MILQA_ACR,amr:MILQA_AMR,auth_time:Math.floor(new Date(proof.verified_at).getTime()/1000)}}};
}
