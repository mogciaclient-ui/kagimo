import QRCode from 'qrcode';
import type {AuthenticationResponseJSON} from '@simplewebauthn/server';
import {query,transaction} from './db';
import {assert,hash,origin,secret} from './core';
import {rateLimit} from './security';
import {adminOrigin,staffSession} from './staff-auth';
import {authenticationOptions,finishAuthentication} from './webauthn';

/** Personal security settings use the employee session, never company permissions. */
export async function staffAccount(path:string[],method:string,body:Record<string,unknown>){
 const action=path.join('/');
 const fresh=method==='POST'&&!['devices/status','devices/approve-verify'].includes(action);
 const s=await staffSession(false,fresh);
 const id=()=>{assert(typeof body.id==='string'&&/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(body.id),'IDを確認してください');return body.id;};
 if(!action&&method==='GET'){
  const [credentials,sessions,staffSessions,logs]=await Promise.all([
   query('SELECT id,device_name,created_at,last_used_at,revoked_at FROM credentials WHERE user_id=$1 ORDER BY created_at DESC',[s.user_id]),
   query("SELECT id,device_name,kind,created_at,last_seen_at FROM sessions WHERE user_id=$1 AND revoked_at IS NULL AND expires_at>now() AND (kind='mobile' OR (last_seen_at>now()-interval '2 hours' AND created_at>now()-interval '12 hours')) ORDER BY created_at DESC",[s.user_id]),
   query("SELECT s.id,c.device_name,'staff' AS kind,s.created_at,s.last_seen_at FROM staff_sessions s JOIN credentials c ON c.id=s.credential_id WHERE s.user_id=$1 AND s.revoked_at IS NULL AND c.revoked_at IS NULL AND s.last_seen_at>now()-interval '30 minutes' AND s.created_at>now()-interval '4 hours' AND s.auth_at>now()-interval '4 hours' ORDER BY s.created_at DESC",[s.user_id]),
   query('SELECT action,target,created_at,user_agent FROM audit_logs WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50',[s.user_id]),
  ]);
  return {name:s.name,email:s.email,organization:'MOGCIA',isAdmin:false,currentSession:s.id,credentials:credentials.rows,sessions:[...staffSessions.rows,...sessions.rows],logs:logs.rows};
 }
 if(action==='revoke'&&method==='POST'){
  const target=id();assert(body.kind==='credential'||body.kind==='session','操作を確認してください');
  await transaction(async db=>{
   await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[s.user_id]);
   if(body.kind==='credential'){
    const owned=await db.query('SELECT id FROM credentials WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL',[target,s.user_id]);assert(owned.rowCount,'この鍵は削除できません',404);
    const remaining=await db.query('SELECT id FROM credentials WHERE user_id=$1 AND revoked_at IS NULL',[s.user_id]);assert(remaining.rows.length>1,'最後の鍵は削除できません 管理者に鍵の再設定を依頼してください');
    await db.query('UPDATE credentials SET revoked_at=now() WHERE id=$1 AND user_id=$2',[target,s.user_id]);
    await db.query('UPDATE sessions SET revoked_at=now() WHERE credential_id=$1 AND user_id=$2',[target,s.user_id]);
    await db.query('UPDATE staff_sessions SET revoked_at=now() WHERE credential_id=$1 AND user_id=$2',[target,s.user_id]);
   }else{
    const a=await db.query('UPDATE sessions SET revoked_at=now() WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL RETURNING id',[target,s.user_id]);
    const b=await db.query('UPDATE staff_sessions SET revoked_at=now() WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL RETURNING id',[target,s.user_id]);assert(a.rowCount||b.rowCount,'このログインは終了できません',404);
   }
   await db.query('INSERT INTO audit_logs(action,user_id,target) VALUES($1,$2,$3)',[body.kind==='credential'?'credential.revoked':'session.revoked',s.user_id,target]);
  });return {ok:true};
 }
 if(action==='devices/create'&&method==='POST'){
  await rateLimit(`add-device:${s.user_id}`,5,600);const token=secret();
  const p=(await query('INSERT INTO device_enrollments(user_id,token_hash) VALUES($1,$2) RETURNING id',[s.user_id,hash(token)])).rows[0];
  return {id:p.id,qr:await QRCode.toDataURL(`${origin}/devices/add#${token}`,{width:260,margin:2})};
 }
 if(action==='devices/status'&&method==='POST'){
  const p=(await query('SELECT status,device_name,expires_at FROM device_enrollments WHERE id=$1 AND user_id=$2',[id(),s.user_id])).rows[0];
  assert(p,'要求が見つかりません',404);assert(new Date(p.expires_at).getTime()>Date.now(),'追加の要求の有効期限が切れました',410);return p;
 }
 if(action==='devices/approve-options'&&method==='POST'){
  await rateLimit(`staff-device-auth:${s.user_id}`,30,60);
  const p=(await query("SELECT id FROM device_enrollments WHERE id=$1 AND user_id=$2 AND status='ready' AND expires_at>now()",[id(),s.user_id])).rows[0];assert(p,'追加できる要求がありません',410);
  return authenticationOptions({staffEnrollmentId:p.id,staffUserId:s.user_id});
 }
 if(action==='devices/approve-verify'&&method==='POST'){
  await rateLimit(`staff-device-verify:${s.user_id}`,30,60);
  const verified=await finishAuthentication(body.response as AuthenticationResponseJSON,adminOrigin);
  assert(verified.userId===s.user_id&&verified.context.staffUserId===s.user_id&&verified.context.staffEnrollmentId,'元の端末と同じアカウントで確認してください',403);
  await transaction(async db=>{
   await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[s.user_id]);
   assert((await db.query('SELECT 1 FROM credentials WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL',[verified.credentialId,s.user_id])).rowCount,'元の鍵は停止されています',403);
   const p=(await db.query("SELECT * FROM device_enrollments WHERE id=$1 AND user_id=$2 AND status='ready' AND expires_at>now() FOR UPDATE",[verified.context.staffEnrollmentId,s.user_id])).rows[0];assert(p,'追加の要求が期限切れ、または使用済みです',410);
   const c=p.credential_data;
   await db.query('INSERT INTO credentials(user_id,credential_id,public_key,sign_count,transports,device_name) VALUES($1,$2,$3,$4,$5,$6)',[s.user_id,c.id,Buffer.from(c.publicKey,'base64url'),c.counter,JSON.stringify(c.transports||[]),p.device_name]);
   await db.query("UPDATE device_enrollments SET status='approved',credential_data=NULL WHERE id=$1",[p.id]);
   await db.query("INSERT INTO audit_logs(action,user_id,target) VALUES('credential.added',$1,$2)",[s.user_id,p.id]);
  });return {ok:true};
 }
 assert(false,'見つかりません',404);
}
