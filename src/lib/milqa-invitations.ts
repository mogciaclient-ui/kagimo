import {createLocalJWKSet,jwtVerify,type JWTPayload} from 'jose';
import {assert,hash,secret,HttpError,origin} from './core';
import {query,transaction} from './db';
import {sendInvitation} from './mail';
import {rateLimit,audit} from './security';
import {MILQA_ACR} from './milqa-identity';
export async function verifiedMilqaOwner(token:string,env:NodeJS.ProcessEnv=process.env):Promise<{subject:string;organization:string;authTime:number}>{
 assert(env.MILQA_OIDC_ENABLED==='1'&&env.OIDC_JWKS,'milqaの招待は利用できません',503);
 const raw=JSON.parse(env.OIDC_JWKS);const keys={keys:raw.keys.filter((k:any)=>k.kty==='RSA').map((k:any)=>({kty:k.kty,n:k.n,e:k.e,kid:k.kid,alg:k.alg,use:k.use}))};
 let p:JWTPayload;try{p=(await jwtVerify(token,createLocalJWKSet(keys),{issuer:'https://www.kagimo.app',audience:env.MILQA_CLIENT_ID||'milqa',algorithms:['RS256'],clockTolerance:30})).payload;}catch{throw new HttpError(401,'本人確認をやり直してください');}
 const m=p.milqa as any;const n=Date.now()/1000;
 assert(typeof p.sub==='string'&&/^[0-9a-f-]{36}$/i.test(p.sub)&&p.role==='authenticated'&&m?.version===1&&m.client_id===(env.MILQA_CLIENT_ID||'milqa')&&Number.isSafeInteger(p.auth_time)&&Number(p.auth_time)>n-3600&&Number(p.auth_time)<=n+30&&m.assurance?.auth_time===p.auth_time&&m.assurance?.acr===MILQA_ACR&&Array.isArray(m.assurance?.amr)&&m.assurance.amr.includes('webauthn')&&m.assurance.amr.includes('user_verification')&&Array.isArray(m.organizations)&&m.organizations.length===1,'milqaの本人確認を確認できません',403);
 const o=m.organizations[0];assert(o?.role==='owner'&&/^[0-9a-f-]{36}$/i.test(o.id),'会社管理者だけが招待できます',403);
 return {subject:p.sub,organization:o.id,authTime:Number(p.auth_time)};
}
export async function inviteMilqaEmployee(token:string,input:Record<string,unknown>){
 const actor=await verifiedMilqaOwner(token);
 const email=String(input.email||'').trim().toLowerCase(),name=String(input.name||'').trim();
 assert(Object.keys(input).every(k=>['email','name'].includes(k))&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&email.length<=254&&name.length>0&&name.length<=120,'氏名とメールアドレスを確認してください');
 assert(process.env.RESEND_API_KEY,'kagimoの招待メール設定が未完了です',503);
 await rateLimit(`milqa-invite:${actor.subject}`,30,3600);
 const invitationToken=secret();
 const result=await transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,82))',[actor.organization]);
  const allowed=(await db.query(`SELECT o.name FROM memberships m JOIN users u ON u.id=m.user_id JOIN organizations o ON o.id=m.organization_id JOIN product_roles pr ON pr.membership_id=m.id AND pr.product='milqa' AND pr.role='owner'
   WHERE m.user_id=$1 AND m.organization_id=$2 AND m.status='active' AND u.status='active' AND o.status='active' AND NOT EXISTS(SELECT 1 FROM staff st WHERE st.user_id=u.id AND st.status<>'active') AND EXISTS(SELECT 1 FROM subscriptions s WHERE s.organization_id=o.id AND s.product_id='milqa' AND s.status IN ('active','trial') AND s.starts_on<=(now() AT TIME ZONE 'Asia/Tokyo')::date AND (s.ends_on IS NULL OR s.ends_on>=(now() AT TIME ZONE 'Asia/Tokyo')::date))
   AND EXISTS(SELECT 1 FROM milqa_oidc_grants g JOIN sessions se ON se.id=g.session_id JOIN credentials cr ON cr.id=se.credential_id AND cr.user_id=se.user_id JOIN milqa_session_proofs proof ON proof.session_id=se.id WHERE se.user_id=m.user_id AND se.revoked_at IS NULL AND se.expires_at>now() AND cr.revoked_at IS NULL AND floor(extract(epoch FROM g.verified_at))=$3 AND g.last_seen_at>now()-interval '30 minutes' AND g.last_seen_at<=now() AND (o.auth_policy='all' OR proof.via_qr OR se.kind='mobile'))`,[actor.subject,actor.organization,actor.authTime])).rows[0];
  assert(allowed,'会社の利用権を確認できません',403);
  const existing=(await db.query(`SELECT m.organization_id FROM memberships m JOIN users u ON u.id=m.user_id JOIN product_roles p ON p.membership_id=m.id AND p.product='milqa' WHERE u.email=$1 AND m.status='active'`,[email])).rows;
  assert(!existing.some(x=>x.organization_id!==actor.organization),'別会社のmilqaアカウントとして登録済みです',409);
  if(existing.length)return {alreadyActive:true,id:null,company:allowed.name};
  assert(!(await db.query("SELECT 1 FROM invitations WHERE email=$1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at>now() AND NOT(organization_id=$2 AND roles ? 'milqa')",[email,actor.organization])).rowCount,'別の招待が進行中です。先に既存の招待を完了してください',409);
  await db.query("UPDATE invitations SET revoked_at=now() WHERE organization_id=$1 AND email=$2 AND roles ? 'milqa' AND used_at IS NULL AND revoked_at IS NULL",[actor.organization,email]);
  const row=(await db.query("INSERT INTO invitations(organization_id,email,name,is_admin,roles,token_hash,invited_by) VALUES($1,$2,$3,false,$4,$5,$6) RETURNING id",[actor.organization,email,name,JSON.stringify({milqa:'viewer'}),hash(invitationToken),actor.subject])).rows[0];
  return {alreadyActive:false,id:row.id,company:allowed.name};
 });
 if(result.alreadyActive)return {ok:true,alreadyActive:true};
 try{await sendInvitation(email,name,result.company,`${origin}/invite#token=${invitationToken}`);}catch{await query('UPDATE invitations SET revoked_at=now(),delivery_failed=true WHERE id=$1',[result.id]);throw new HttpError(502,'本人確認の招待メールを送れませんでした。再送してください');}
 await audit('milqa.employee_invited',actor.subject,email,actor.organization);
 return {ok:true,alreadyActive:false};
}
