import {recordLoginQrReuseReport} from '@/lib/qr-reuse-report';
import {dispatchLogoutJobs} from '@/lib/backchannel-logout';
import {externalInteraction,revokeExternalUserGrants} from '@/lib/external-access';
import {upmoInteraction,upmoAccess,bindUpmoSession} from '@/lib/upmo-identity';
import {milqaInteraction,milqaAccess,bindMilqaSession} from '@/lib/milqa-identity';
import {saveSignalCompany} from '@/lib/signal-company';
import {signalAccess} from '@/lib/signal-access';
import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import QRCode from 'qrcode';
import { query, transaction } from '@/lib/db';
import { assert, audit, browserSecret, createSession, deviceName, hash, HttpError, ip, numberChoices, origin, rateLimit, sameOrigin, secret, session } from '@/lib/security';
import { authenticationOptions, finishAuthentication, finishRegistration, lookupInvitation, registrationOptions } from '@/lib/webauthn';
import { queueSecurityNotice, sendInvitation } from '@/lib/mail';
import { readInteraction } from '@/lib/interaction';
import {consumeChallenge,saveChallenge} from '@/lib/webauthn';
import {generateRegistrationOptions,verifyRegistrationResponse} from '@simplewebauthn/server';
import {rpID} from '@/lib/core';
import {staffRedirect} from '@/lib/staff-auth';
import {contractAllowed} from '@/lib/contracts';
import {revokeAuthentication} from '@/lib/credential-recovery';
import {authorizeCompanyCredentialChange} from '@/lib/company-credentials';
export const runtime='nodejs';
export const dynamic='force-dynamic';
type Body = Record<string, any>; // Request fields are validated at the boundary for each operation.
const json=(data: unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'no-store'}});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function id(value: unknown): string {assert(typeof value==='string' && uuid.test(value),'対象のIDが不正です');return value;}
function registeredDeviceName(value:unknown,ua:string){
 if(value===undefined)return deviceName(ua);
 assert(typeof value==='string'&&value.trim().length>0&&value.trim().length<=100&&!/[\u0000-\u001f\u007f]/.test(value),'端末の名前を100文字以内で入力してください');return value.trim();
}
function requirePendingLogin(r:Record<string,any>){
 if(r.status==='expired')throw new HttpError(410,'QRの有効期限が切れました','QR_EXPIRED');
 if(r.status==='approved'||r.status==='completed')throw new HttpError(410,'このQRはすでに使われています','QR_USED');
 if(r.status==='denied')throw new HttpError(410,'このログイン要求は無効になりました','LOGIN_DENIED');
 assert(['pending','scanned'].includes(r.status),'この要求は利用できません',410);
}
async function expireLogin(requestId: string) {
 const {rows}=await query(`UPDATE login_requests SET status='expired' WHERE id=$1 AND
 ((status IN ('pending','scanned') AND expires_at<=now()) OR (status='approved' AND approved_at<=now()-interval '30 seconds')) RETURNING *`,[requestId]);
 if(rows[0]) await audit('login.expired',rows[0].user_id,requestId);
}
async function loginRequest(requestId: string,token: string,browser=false) {
 await expireLogin(requestId);
 const {rows}=await query(`SELECT l.*,p.name AS product_name,p.redirect_uris AS product_redirect_uris FROM login_requests l JOIN products p ON p.id=l.product_id
 WHERE l.id=$1 AND ${browser?'l.browser_secret_hash':'l.qr_secret_hash'}=$2`,[requestId,hash(token)]);
 assert(rows[0],'ログイン要求が見つかりません',404);return rows[0];
}
async function handler(req: NextRequest,method: 'GET'|'POST') {
 const path=req.nextUrl.pathname.replace('/api/','');
 if(method==='POST') sameOrigin(req);
 if(!process.env.DATABASE_URL && process.env.LOCAL_DATABASE!=='embedded') throw new HttpError(503,'サーバーの接続設定が必要です 管理者にお問い合わせください');
 let body: Body={};
 if(method==='POST') {
  assert(Number(req.headers.get('content-length')||0)<100_000,'リクエストが大きすぎます',413);
  body=await req.json();
  assert(body && typeof body==='object' && !Array.isArray(body),'入力が不正です');
 }
 const ua=req.headers.get('user-agent')||'';
 if(path==='health' && method==='GET') {await query('SELECT 1');return json({ready:true});}
 if(path==='login/staff' && method==='POST') {
  await rateLimit(`staff-continue:${ip(req)}`,30,60);
  const s=await session(false,true);
  return json({redirect:await staffRedirect(s.user_id,s.credential_id,new Date(s.auth_at))});
 }
 if(path==='login/company' && method==='POST') {
  const jar=await cookies(),uid=readInteraction(jar.get('kg_interaction')?.value);
  assert(uid,'Signalのログイン要求が期限切れです',403);
  return json(await saveSignalCompany(uid,jar.get('kg_session')?.value||'',id(body.organizationId)));
 }
 if(path==='login/create' && method==='POST') {
  await rateLimit(`create:${ip(req)}`,30,60);
  const browser=await browserSecret();const token=secret();const numbers=numberChoices();
  const interaction=readInteraction((await cookies()).get('kg_interaction')?.value);
  await query(`UPDATE login_requests SET status='expired' WHERE browser_secret_hash=$1 AND status IN ('pending','scanned','approved')`,[hash(browser)]);
  const milqa=await milqaInteraction(interaction);
  const upmo=await upmoInteraction(interaction);
  const external=await externalInteraction(interaction);
  const product=(await query('SELECT * FROM products WHERE id=$1',[external?external.product_id:upmo?'upmo':milqa?'milqa':body.product||'signal'])).rows[0]; assert(product,'このサービスは登録されていません',404);
  assert(product.id!=='upmo'||upmo,'upmoのログイン要求から開き直してください',403);
  assert(product.id!=='milqa'||milqa,'milqaのログイン要求から開き直してください',403);
  const {rows}=await query(`INSERT INTO login_requests(product_id,qr_secret_hash,browser_secret_hash,number,candidates,pc_ip,pc_user_agent,interaction_uid)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,expires_at`,[product.id,hash(token),hash(browser),numbers.number,JSON.stringify(numbers.candidates),ip(req),ua,interaction]);
  const url=`${origin}/approve/${rows[0].id}#${token}`;
  return json({id:rows[0].id,expiresAt:rows[0].expires_at,number:numbers.number,product:product.name,returnDomain:upmo?new URL(upmo.redirect).host:milqa?new URL(milqa.redirect).host:interaction&&process.env.SIGNAL_REDIRECT_URI?new URL(process.env.SIGNAL_REDIRECT_URI).host:undefined,qr:await QRCode.toDataURL(url,{margin:2,width:280,errorCorrectionLevel:'M',color:{dark:'#1A1A1A',light:'#FFFFFF'}})});
 }
 if(path==='login/status' && method==='GET') {
  const browser=(await cookies()).get('kg_browser')?.value; assert(browser,'このPCからの要求を確認できません',403);
  const r=await loginRequest(id(req.nextUrl.searchParams.get('id')),browser,true);
  return json({status:r.status});
 }
 if(path==='login/scan' && method==='POST') {
  await rateLimit(`scan:${ip(req)}`,60,60);
  const r=await loginRequest(id(body.id),String(body.token||''));
  requirePendingLogin(r);
  const changed=await query(`UPDATE login_requests SET status='scanned' WHERE id=$1 AND status IN ('pending','scanned') AND expires_at>now() RETURNING id`,[r.id]);
  if(!changed.rowCount){const current=await loginRequest(r.id,String(body.token||''));requirePendingLogin(current);throw new HttpError(410,'QRの有効期限が切れました','QR_EXPIRED');}
  const redirect=r.product_id==='signal'?process.env.SIGNAL_REDIRECT_URI:r.product_redirect_uris?.[0];
  return json({product:r.product_name,domain:redirect?new URL(redirect).host:null,device:deviceName(r.pc_user_agent),location:r.pc_location,createdAt:r.created_at,expiresAt:r.expires_at});
 }
 if(path==='login/deny' && method==='POST') {
  const r=await loginRequest(id(body.id),String(body.token||''));
  const {rows}=await query(`UPDATE login_requests SET status='denied' WHERE id=$1 AND status IN ('pending','scanned') AND expires_at>now() RETURNING id`,[r.id]);
  assert(rows[0],'この要求はすでに終了しています',410);
  let userId: string|undefined;try{userId=(await session()).user_id;}catch{}
  await audit('login.not_me',userId,r.id,undefined,req);
  await queueSecurityNotice(userId,'心当たりのないログイン要求が拒否されました');
  return json({ok:true});
 }
 if(path==='login/options' && method==='POST') {
  await rateLimit(`auth:${ip(req)}`,30,60);
  if(body.id) {
   const r=await loginRequest(id(body.id),String(body.token||''));
   requirePendingLogin(r);
   assert(typeof body.number==='string'?/^[0-9]{2}$/.test(body.number):typeof body.number==='number'&&Number.isInteger(body.number)&&body.number>=10&&body.number<=99,'PCに表示された2桁の番号を入力してください');
   if(Number(body.number)!==r.number) {
    await query(`UPDATE login_requests SET status='denied' WHERE id=$1 AND status IN ('pending','scanned')`,[r.id]);
    await audit('login.number_mismatch',undefined,r.id,undefined,req);
    throw new HttpError(403,'番号が一致しないため、このログイン要求を無効にしました','LOGIN_DENIED');
   }
   return json(await authenticationOptions({requestId:r.id,qrHash:hash(String(body.token)),number:Number(body.number)}));
  }
  const milqa=await milqaInteraction(readInteraction((await cookies()).get('kg_interaction')?.value));
  assert(body.product!=='milqa'||milqa,'milqaのログイン要求が期限切れです milqaからログインし直してください',403);
  const upmo=await upmoInteraction(readInteraction((await cookies()).get('kg_interaction')?.value));
  return json(await authenticationOptions({direct:true,...(upmo&&body.intent!=='staff'&&body.intent!=='account'?{upmoInteraction:upmo.uid}:{}),...(milqa&&body.intent!=='staff'&&body.intent!=='account'?{milqaInteraction:milqa.uid}:{}),intent:body.intent==='staff'?'staff':body.intent==='account'?'account':'service'}));
 }
 if(path==='login/verify' && method==='POST') {
  await rateLimit(`verify:${ip(req)}`,30,60);
  const result=await finishAuthentication(body.response);
  await rateLimit(`user:${result.userId}`,30,60);
  if(result.context.enrollmentId) {
   const s=await session(false,true);assert(s.user_id===result.userId,'元の端末と同じアカウントで確認してください',403);
   await transaction(async db=>{
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[s.user_id]);
    assert((await db.query('SELECT 1 FROM credentials WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL',[result.credentialId,s.user_id])).rowCount,'元の鍵は停止されています',403);
    const p=(await db.query(`SELECT * FROM device_enrollments WHERE id=$1 AND user_id=$2 AND status='ready' AND expires_at>now() FOR UPDATE`,[result.context.enrollmentId,result.userId])).rows[0];
    assert(p,'追加の要求が期限切れ、または使用済みです',410);
    const c=p.credential_data;
    await db.query(`INSERT INTO credentials(user_id,credential_id,public_key,sign_count,transports,device_name) VALUES($1,$2,$3,$4,$5,$6)`,[s.user_id,c.id,Buffer.from(c.publicKey,'base64url'),c.counter,JSON.stringify(c.transports||[]),p.device_name]);
    await db.query(`UPDATE device_enrollments SET status='approved',credential_data=NULL WHERE id=$1`,[p.id]);
   });
   await audit('credential.added',s.user_id,String(result.context.enrollmentId),s.membership.organization_id,req);return json({ok:true});
  }
  if(result.context.requestId) {
   await expireLogin(result.context.requestId);
   const current=(await query('SELECT * FROM login_requests WHERE id=$1 AND qr_secret_hash=$2',[result.context.requestId,result.context.qrHash])).rows[0];
   assert(current,'このログイン要求を確認できません',404);requirePendingLogin(current);
   const access=current.product_id==='signal'?await signalAccess(result.userId):null;
   const operator=Boolean(access?.operator);
   assert(current.product_id==='signal'?Boolean(access):current.product_id==='upmo'?Boolean(await upmoAccess(result.userId)):current.product_id==='milqa'?Boolean(await milqaAccess(result.userId)):await contractAllowed(result.userId,current.product_id),'このサービスの契約は利用できません',403);
   const {rowCount}=await query(`UPDATE login_requests l SET status='approved',user_id=$2,credential_id=$3,approved_at=now()
    WHERE l.id=$1 AND l.qr_secret_hash=$4 AND l.number=$5 AND l.status IN ('pending','scanned') AND l.expires_at>now()
    AND (EXISTS (SELECT 1 FROM memberships m JOIN organizations o ON o.id=m.organization_id JOIN product_roles pr ON pr.membership_id=m.id
    WHERE m.user_id=$2 AND m.status='active' AND o.status='active' AND pr.product=l.product_id) OR ($6 AND l.product_id='signal' AND EXISTS(SELECT 1 FROM staff f WHERE f.user_id=$2 AND f.role='owner' AND f.status='active' AND f.products='[]'::jsonb)))
    AND EXISTS (SELECT 1 FROM credentials c JOIN users u ON u.id=c.user_id WHERE c.id=$3 AND c.revoked_at IS NULL AND u.status='active')`,
    [result.context.requestId,result.userId,result.credentialId,result.context.qrHash,result.context.number,operator]);
   assert(rowCount,'この要求は期限切れ、またはこのサービスを利用する権限がありません',403);
   if(current.product_id==='upmo'){
    assert(await upmoInteraction(current.interaction_uid),'upmoのログイン要求を確認できません',403);
    await query('INSERT INTO upmo_login_proofs(request_id,verified_at) VALUES($1,$2)',[current.id,result.verifiedAt]);
   }
   if(current.product_id==='milqa'){
    assert(await milqaInteraction(current.interaction_uid),'milqaのログイン要求を確認できません',403);
    await query('INSERT INTO milqa_login_proofs(request_id,verified_at) VALUES($1,$2)',[current.id,result.verifiedAt]);
   }
   await createSession(result.userId,result.credentialId,ua,'mobile');
   await audit('login.approved',result.userId,result.context.requestId,undefined,req);
   return json({ok:true});
  }
  if(result.context.intent==='staff'){
   const redirect=await staffRedirect(result.userId,result.credentialId);
   const mobile=/iPhone|iPad|Android/.test(ua);
   const allowed=await query(`SELECT 1 FROM memberships m JOIN organizations o ON o.id=m.organization_id WHERE m.user_id=$1 AND m.status='active' AND o.status='active' AND (o.auth_policy='all' OR $2) LIMIT 1`,[result.userId,mobile]);
   if(allowed.rowCount)await createSession(result.userId,result.credentialId,ua,mobile?'mobile':'pc');
   return json({redirect});
  }
  const accountMobile=result.context.intent==='account'&&/iPhone|iPad|Android/.test(ua);
  const allowed=(await query(`SELECT 1 FROM memberships m JOIN organizations o ON o.id=m.organization_id
   WHERE m.user_id=$1 AND m.status='active' AND o.status='active' AND (o.auth_policy='all' OR $2) LIMIT 1`,[result.userId,accountMobile])).rowCount;
  assert(allowed,'この会社ではスマホのQRログインを利用してください',403);
  const milqa=await milqaInteraction(readInteraction((await cookies()).get('kg_interaction')?.value));
  const upmo=await upmoInteraction(readInteraction((await cookies()).get('kg_interaction')?.value));
  if(result.context.upmoInteraction){
   assert(upmo&&upmo.uid===result.context.upmoInteraction,'ログイン要求が変わりました やり直してください',403);
   assert(await upmoAccess(result.userId,undefined,false),'upmoを利用する権限がありません',403);
  }
  if(result.context.milqaInteraction){
   assert(milqa&&milqa.uid===result.context.milqaInteraction,'ログイン要求が変わりました やり直してください',403);
   assert(await milqaAccess(result.userId,undefined,false),'milqaを利用する権限がありません',403);
  }
  const created=await createSession(result.userId,result.credentialId,ua,accountMobile?'mobile':'pc');
  if(result.context.upmoInteraction)await bindUpmoSession(created.token,result.context.upmoInteraction,result.verifiedAt);
  if(result.context.milqaInteraction)await bindMilqaSession(created.token,result.context.milqaInteraction,result.verifiedAt);
  await audit('login.direct',result.userId,undefined,undefined,req);
  const interaction=readInteraction((await cookies()).get('kg_interaction')?.value);
  return json({redirect:interaction&&result.context.intent!=='account'?`/interaction/${interaction}/finish`:'/account'});
 }
 if(path==='login/redeem' && method==='POST') {
  const browser=(await cookies()).get('kg_browser')?.value;assert(browser,'このPCからの要求を確認できません',403);
  const requestId=id(body.id);await expireLogin(requestId);
  const r=await transaction(async db=>{
   const {rows}=await db.query(`UPDATE login_requests l SET status='completed',completed_at=now()
    WHERE l.id=$1 AND l.browser_secret_hash=$2 AND l.status='approved' AND l.approved_at>now()-interval '30 seconds'
    AND EXISTS(SELECT 1 FROM credentials c JOIN users u ON u.id=c.user_id WHERE c.id=l.credential_id AND c.revoked_at IS NULL AND u.status='active')
    AND (EXISTS(SELECT 1 FROM memberships m JOIN organizations o ON o.id=m.organization_id JOIN product_roles p ON p.membership_id=m.id
    WHERE m.user_id=l.user_id AND m.status='active' AND o.status='active' AND p.product=l.product_id) OR ($3 AND l.product_id='signal' AND EXISTS(SELECT 1 FROM staff f WHERE f.user_id=l.user_id AND f.role='owner' AND f.status='active' AND f.products='[]'::jsonb))) RETURNING l.*`,[requestId,hash(browser),process.env.SIGNAL_OPERATOR_ACCESS_ENABLED==='1']);
   assert(rows[0],'このPCではログインを完了できません QRを表示し直してください',403);
   if(rows[0].product_id==='signal')assert(await signalAccess(rows[0].user_id,db),'このサービスを利用できません',403);
   if(rows[0].product_id==='upmo'){
    assert(await upmoInteraction(rows[0].interaction_uid,db),'upmoのログイン要求を確認できません',403);
    assert(await upmoAccess(rows[0].user_id,db),'upmoを利用する権限がありません',403);
   }
   if(rows[0].product_id==='milqa'){
    assert(await milqaInteraction(rows[0].interaction_uid,db),'milqaのログイン要求を確認できません',403);
    assert(await milqaAccess(rows[0].user_id,db),'milqaを利用する権限がありません',403);
   }
   await db.query('INSERT INTO product_sessions(user_id,product_id,login_request_id) VALUES($1,$2,$3)',[rows[0].user_id,rows[0].product_id,requestId]);
   return rows[0];
  });
  const created=await createSession(r.user_id,r.credential_id,ua,'pc');
  if(await externalInteraction(r.interaction_uid))await query('INSERT INTO external_session_proofs(session_id,interaction_uid,via_qr) SELECT id,$2,true FROM sessions WHERE token_hash=$1',[hash(created.token),r.interaction_uid]);
  if(r.product_id==='upmo'){
   const proof=(await query('DELETE FROM upmo_login_proofs WHERE request_id=$1 RETURNING verified_at',[r.id])).rows[0];
   assert(proof,'upmoの本人確認が必要です',403);
   await bindUpmoSession(created.token,r.interaction_uid,new Date(proof.verified_at),undefined,true);
  }
  if(r.product_id==='milqa'){
   const proof=(await query('DELETE FROM milqa_login_proofs WHERE request_id=$1 RETURNING verified_at',[r.id])).rows[0];
   assert(proof,'milqaの本人確認が必要です',403);
   await bindMilqaSession(created.token,r.interaction_uid,new Date(proof.verified_at),undefined,true);
  }
  await audit('login.completed',r.user_id,r.id,undefined,req);
  return json({redirect:r.interaction_uid?`/interaction/${r.interaction_uid}/finish`:'/account'});
 }
 if(path==='invitation/info' && method==='POST') {
  await rateLimit(`invite:${ip(req)}`,30,60);
  const i=await lookupInvitation(String(body.token||''),String(body.transfer||''));
  return json({name:i.name,email:i.email,organization:i.organization_name,roles:i.roles,policy:i.auth_policy});
 }
 if(path==='invitation/transfer' && method==='POST') {
  await rateLimit(`transfer:${ip(req)}`,10,60);
  const i=await lookupInvitation(String(body.token||''),'');const token=secret();
  const transfer=(await query(`INSERT INTO enrollment_transfers(invitation_id,token_hash) VALUES($1,$2) RETURNING expires_at`,[i.id,hash(token)])).rows[0];
  const qr=await QRCode.toDataURL(`${origin}/invite#transfer=${token}`,{width:280,margin:2});
  return json({qr,expiresAt:transfer.expires_at});
 }
 if(path==='invitation/status' && method==='POST') {
  await rateLimit(`invite-status:${ip(req)}`,120,60);
  const {rows}=await query('SELECT used_at,revoked_at,expires_at FROM invitations WHERE token_hash=$1',[hash(String(body.token||''))]);
  assert(rows[0],'招待が見つかりません',404);return json({completed:!!rows[0].used_at});
 }
 if(path==='register/options' && method==='POST') {
  await rateLimit(`register:${ip(req)}`,15,60);
  assert(!body.pc || !/iPhone|iPad|Android/.test(ua),'端末の選択を確認してください');
  return json(await registrationOptions(String(body.token||''),String(body.transfer||''),Boolean(body.pc)||!/iPhone|iPad|Android/.test(ua)));
 }
 if(path==='register/verify' && method==='POST') {
  await rateLimit(`register-verify:${ip(req)}`,15,60);
  const r=await finishRegistration(body.response,registeredDeviceName(body.deviceName,ua));
  await createSession(r.userId,r.credentialId,ua,r.kind);return json({ok:true});
 }
 if(path==='me' && method==='GET') {
  const s=await session();
  const [credentials,sessions,logs]=await Promise.all([
   query('SELECT id,device_name,created_at,last_used_at,revoked_at FROM credentials WHERE user_id=$1 ORDER BY created_at DESC',[s.user_id]),
   query('SELECT id,device_name,kind,created_at,last_seen_at FROM sessions WHERE user_id=$1 AND revoked_at IS NULL AND expires_at>now() ORDER BY created_at DESC',[s.user_id]),
   query('SELECT action,target,created_at,user_agent FROM audit_logs WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50',[s.user_id]),
  ]);
  return json({name:s.name,email:s.email,organization:s.membership.organization_name,isAdmin:s.membership.is_admin,currentSession:s.id,credentials:credentials.rows,sessions:sessions.rows,logs:logs.rows});
 }
 if(path==='devices/create' && method==='POST') {
  const s=await session(false,true);await rateLimit(`add-device:${s.user_id}`,5,600);const token=secret();
  const p=(await query('INSERT INTO device_enrollments(user_id,token_hash) VALUES($1,$2) RETURNING id',[s.user_id,hash(token)])).rows[0];
  return json({id:p.id,qr:await QRCode.toDataURL(`${origin}/devices/add#${token}`,{width:260,margin:2})});
 }
 if(path==='devices/status' && method==='POST') {
  const s=await session();const p=(await query('SELECT status,device_name,expires_at FROM device_enrollments WHERE id=$1 AND user_id=$2',[id(body.id),s.user_id])).rows[0];
  assert(p,'要求が見つかりません',404);assert(new Date(p.expires_at).getTime()>Date.now(),'追加の要求の有効期限が切れました',410);return json(p);
 }
 if(path==='devices/options' && method==='POST') {
  await rateLimit(`device-options:${ip(req)}`,20,60);
  const p=(await query(`SELECT d.*,u.name,u.email FROM device_enrollments d JOIN users u ON u.id=d.user_id WHERE d.token_hash=$1 AND d.status='pending' AND d.expires_at>now() AND u.status='active'`,[hash(String(body.token||''))])).rows[0];
  if(!p)throw new HttpError(410,'この追加用QRは有効期限切れ、または使用済みです','ENROLLMENT_QR_EXPIRED');
  const pc=!/iPhone|iPad|Android/.test(ua);
  if(pc){const allowed=(await query(`SELECT 1 FROM memberships m JOIN organizations o ON o.id=m.organization_id WHERE m.user_id=$1 AND m.status='active' AND o.status='active' AND o.auth_policy='all'`,[p.user_id])).rowCount;assert(allowed,'この会社ではスマホのみ登録できます',403);}
  const existing=(await query('SELECT credential_id FROM credentials WHERE user_id=$1 AND revoked_at IS NULL',[p.user_id])).rows;
  const options=await generateRegistrationOptions({rpName:'kagimo.',rpID,userName:p.email,userID:new TextEncoder().encode(p.user_id),userDisplayName:p.name,
   authenticatorSelection:{residentKey:'required',userVerification:'required'},attestationType:'none',excludeCredentials:existing.map(c=>({id:c.credential_id}))});
  await saveChallenge(options.challenge,'add-device',{id:p.id,userId:p.user_id});return json(options);
 }
 if(path==='devices/verify' && method==='POST') {
  const c=await consumeChallenge('add-device');const v=await verifyRegistrationResponse({response:body.response,expectedChallenge:c.challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true});
  assert(v.verified&&v.registrationInfo,'本人確認に失敗しました',403);const credential=v.registrationInfo.credential;
  const changed=await query(`UPDATE device_enrollments SET status='ready',credential_data=$2,device_name=$3 WHERE id=$1 AND status='pending' AND expires_at>now() RETURNING id`,[c.context.id,JSON.stringify({...credential,publicKey:Buffer.from(credential.publicKey).toString('base64url')}),registeredDeviceName(body.deviceName,ua)]);
  if(!changed.rowCount)throw new HttpError(410,'追加用QRの有効期限が切れました','ENROLLMENT_QR_EXPIRED');return json({ok:true});
 }
 if(path==='devices/approve-options' && method==='POST') {
  const s=await session(false,true);const p=(await query(`SELECT id FROM device_enrollments WHERE id=$1 AND user_id=$2 AND status='ready' AND expires_at>now()`,[id(body.id),s.user_id])).rows[0];
  assert(p,'追加できる要求がありません',410);return json(await authenticationOptions({enrollmentId:p.id}));
 }
 if(path==='me/revoke' && method==='POST') {
  const s=await session(false,true);
  if(body.kind==='credential') {
   await transaction(async db=>{
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[s.user_id]);
    const remaining=(await db.query('SELECT id FROM credentials WHERE user_id=$1 AND revoked_at IS NULL',[s.user_id])).rows;
    assert(remaining.length>1,'最後の鍵は削除できません 管理者に鍵の再設定を依頼してください');
    await db.query('UPDATE credentials SET revoked_at=now() WHERE id=$1 AND user_id=$2',[id(body.id),s.user_id]);
    await db.query('UPDATE sessions SET revoked_at=now() WHERE credential_id=$1 AND user_id=$2',[body.id,s.user_id]);
   });
  } else await query('UPDATE sessions SET revoked_at=now() WHERE id=$1 AND user_id=$2',[id(body.id),s.user_id]);
  await audit('session.revoked',s.user_id,String(body.id),s.membership.organization_id,req);return json({ok:true});
 }
 if(path==='logout' && method==='POST') {
  const token=(await cookies()).get('kg_session')?.value;
  if(token) await query('UPDATE sessions SET revoked_at=now() WHERE token_hash=$1',[hash(token)]);
  (await cookies()).delete('kg_session');return json({ok:true});
 }
 if(path==='security/report' && method==='POST') {
  await rateLimit(`security-report:${ip(req)}`,3,600);
  let userId:string|undefined,organizationId:string|undefined,target:string;
  if(body.context==='login'){
   const r=await loginRequest(id(body.id),String(body.token||''));
   assert(r.status==='approved'||r.status==='completed','使用済みのQRだけを報告できます',400);
   assert(r.user_id,'このQRの利用者を確認できません 管理者に直接お問い合わせください',400);
   userId=r.user_id;target=`login:${r.id}`;
  }else{
   assert(body.context==='invitation','報告の対象が不正です');
   const token=String(body.token||''),transfer=String(body.transfer||'');assert(token||transfer,'招待リンクを確認できません',404);
   const {rows}=await query(`SELECT i.id,i.used_at,i.organization_id,u.id AS user_id FROM invitations i
    LEFT JOIN enrollment_transfers t ON t.invitation_id=i.id
    LEFT JOIN users u ON u.email=i.email
    WHERE (i.token_hash=$1 AND $2='') OR t.token_hash=$2 LIMIT 1`,[hash(token),transfer?hash(transfer):'']);
   const i=rows[0];assert(i&&i.used_at&&i.user_id,'使用済みの招待を確認できません',404);
   userId=i.user_id;organizationId=i.organization_id;target=`invitation:${i.id}`;
  }
  await rateLimit(`security-report-target:${target}`,1,3600);
  if(body.context==='login')await recordLoginQrReuseReport(id(body.id),ip(req),ua);
  else await audit('security.qr_reuse_reported',userId,target,organizationId,req);
  await queueSecurityNotice(userId,'使用済みのQRについて、心当たりがないとの報告がありました');
  return json({ok:true});
 }
 if(path==='admin/overview' && method==='GET') {
  const s=await session(true);const org=s.membership.organization_id;
  const [members,invitations,logs,credentials]=await Promise.all([
   query(`SELECT m.id,m.user_id,u.name,u.email,m.status,m.is_admin,MAX(c.last_used_at) AS last_login,
    (SELECT role FROM product_roles WHERE membership_id=m.id AND product='signal') AS role
    FROM memberships m JOIN users u ON u.id=m.user_id LEFT JOIN credentials c ON c.user_id=u.id
    WHERE m.organization_id=$1 GROUP BY m.id,u.id ORDER BY u.name`,[org]),
   query('SELECT id,email,name,expires_at,used_at,revoked_at FROM invitations WHERE organization_id=$1 ORDER BY created_at DESC LIMIT 30',[org]),
   query(`SELECT l.*,u.name FROM audit_logs l LEFT JOIN users u ON u.id=l.user_id WHERE l.organization_id=$1 ORDER BY l.created_at DESC LIMIT 100`,[org]),
   query('SELECT c.id,c.device_name,c.created_at,c.last_used_at,c.revoked_at,u.name,u.id AS user_id FROM credentials c JOIN users u ON u.id=c.user_id JOIN memberships m ON m.user_id=u.id WHERE m.organization_id=$1 ORDER BY c.created_at DESC',[org]),
  ]);
  return json({name:s.name,organization:s.membership.organization_name,policy:s.membership.auth_policy,members:members.rows,invitations:invitations.rows,logs:logs.rows,credentials:credentials.rows});
 }
 if(path==='admin/invite' && method==='POST') {
  const s=await session(true,true);await rateLimit(`admin-invite:${s.user_id}`,20,3600);
  const email=String(body.email||'').trim().toLowerCase(), name=String(body.name||'').trim();
  assert(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length<=254 && name.length>0 && name.length<=100,'名前とメールアドレスを確認してください');
  const role=String(body.role||'viewer');assert(['owner','editor','approver','viewer'].includes(role),'役割が不正です');
  assert(process.env.RESEND_API_KEY,'招待メールの送信設定がまだ完了していません',503);
  const token=secret();let resetUserId=null;
  if(body.resetUserId) {
   const target=(await query('SELECT u.* FROM users u JOIN memberships m ON m.user_id=u.id WHERE u.id=$1 AND m.organization_id=$2',[id(body.resetUserId),s.membership.organization_id])).rows[0];
   assert(target && target.email===email,'対象のメンバーを確認できません',403);resetUserId=target.id;
   assert(target.id!==s.user_id,'自分の鍵は復旧できません 別の管理者に依頼してください',403);
   assert(!(await query('SELECT 1 FROM staff WHERE user_id=$1',[target.id])).rowCount,'MOGCIA社員の鍵は社員管理画面からownerが復旧してください',403);
  }
  const invitation=await transaction(async db=>{
   if(resetUserId) {
    await authorizeCompanyCredentialChange(db,resetUserId,s.membership.organization_id);
    await revokeAuthentication(db,resetUserId);
   }
   await db.query('UPDATE invitations SET revoked_at=now(),delivery_failed=false WHERE email=$1 AND organization_id=$2 AND used_at IS NULL',[email,s.membership.organization_id]);
   return (await db.query(`INSERT INTO invitations(organization_id,email,name,roles,token_hash,invited_by,reset_user_id) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
   [s.membership.organization_id,email,name,JSON.stringify({signal:role}),hash(token),s.user_id,resetUserId])).rows[0];
  });
  try {await sendInvitation(email,name,s.membership.organization_name,`${origin}/invite#token=${token}`);}
  catch(e) {await query('UPDATE invitations SET revoked_at=now(),delivery_failed=true WHERE id=$1',[invitation.id]);throw e;}
  await audit(resetUserId?'credential.reset':'invitation.sent',s.user_id,email,s.membership.organization_id,req);return json({ok:true});
 }
 if(path==='admin/member' && method==='POST') {
  const s=await session(true,true);
  const m=(await query('SELECT * FROM memberships WHERE id=$1 AND organization_id=$2',[id(body.id),s.membership.organization_id])).rows[0];
  assert(m,'メンバーが見つかりません',404);assert(m.user_id!==s.user_id,'自分自身の停止はできません');
  assert(['active','suspended'].includes(body.status),'状態が不正です');
  await transaction(async db=>{
   await db.query('UPDATE memberships SET status=$2 WHERE id=$1',[m.id,body.status]);
   if(body.status==='suspended') {
    await revokeExternalUserGrants(db as any,m.user_id,s.membership.organization_id);
    await db.query('UPDATE sessions SET revoked_at=now() WHERE user_id=$1',[m.user_id]);
    await db.query(`DELETE FROM oidc_store WHERE payload->>'accountId'=$1`,[m.user_id]);
    await db.query('UPDATE product_sessions SET revoked_at=now() WHERE user_id=$1',[m.user_id]);
   }
  });
  await dispatchLogoutJobs().catch(()=>{});
  await audit(`member.${body.status}`,s.user_id,m.user_id,s.membership.organization_id,req);return json({ok:true});
 }
 if(path==='admin/credential' && method==='POST') {
  const s=await session(true,true);
  await transaction(async db=>{
   const credential=(await db.query('SELECT user_id FROM credentials WHERE id=$1',[id(body.id)])).rows[0];
   assert(credential,'対象の端末が見つかりません',404);
   await authorizeCompanyCredentialChange(db,credential.user_id,s.membership.organization_id);
   await db.query('UPDATE credentials SET revoked_at=now() WHERE id=$1',[body.id]);
   await db.query('UPDATE sessions SET revoked_at=now() WHERE credential_id=$1',[body.id]);
  });
  await audit('credential.revoked',s.user_id,String(body.id),s.membership.organization_id,req);return json({ok:true});
 }
 if(path==='admin/policy' && method==='POST') {
  const s=await session(true,true);assert(['mobile','all'].includes(body.policy),'設定が不正です');
  await query('UPDATE organizations SET auth_policy=$2 WHERE id=$1',[s.membership.organization_id,body.policy]);
  await audit('policy.updated',s.user_id,body.policy,s.membership.organization_id,req);return json({ok:true});
 }
 throw new HttpError(404,'ページが見つかりません');
}
async function run(req:NextRequest,method:'GET'|'POST') {
 try{return await handler(req,method);}catch(error){
  if(error instanceof HttpError)return json({error:error.message,code:error.code,details:error.details},error.status);
  if(error instanceof SyntaxError)return json({error:'入力の形式が正しくありません'},400);
  console.error('API failure',error instanceof Error?error.name:'unknown');
  return json({error:'処理を完了できませんでした 時間をおいてもう一度お試しください'},500);
 }
}
export const GET=(req:NextRequest)=>run(req,'GET');
export const POST=(req:NextRequest)=>run(req,'POST');
