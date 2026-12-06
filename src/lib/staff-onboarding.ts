import {randomUUID} from 'node:crypto';
import {query,transaction} from './db';
import {assert,hash,secret,origin,HttpError} from './core';
import {requireStaffFresh,authorizeStaff,type StaffIdentity} from './staff-policy';
import {sendInvitation} from './mail';
import {syncSignalIdentity} from './signal-identity-client';
import {revokeAuthentication} from './credential-recovery';
type Staff=StaffIdentity;
const uuid=(v:unknown)=>typeof v==='string'&&/^[a-f0-9-]{36}$/.test(v);
export async function configureSignalLogin(actor:Staff,input:Record<string,any>,sync=syncSignalIdentity){
 authorizeStaff(actor,'staff');requireStaffFresh(actor);
 assert(uuid(input.userId)&&uuid(input.organizationId)&&typeof input.enabled==='boolean','対象を確認してください');
 const uid=input.signalSubject===undefined?'':String(input.signalSubject).trim();assert(!uid||/^[A-Za-z0-9_-]{1,128}$/.test(uid),'Signal IDを確認してください');
 assert(input.reason&&typeof input.reason==='string'&&input.reason.trim().length>0&&input.reason.trim().length<=500,'変更の理由を入力してください');
 let failure:unknown;
 const result=await transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,487003))',[input.userId]);
  const target=(await db.query(`SELECT u.id,u.name,u.email,m.id AS membership_id FROM users u JOIN staff f ON f.user_id=u.id JOIN memberships m ON m.user_id=u.id JOIN organizations o ON o.id=m.organization_id WHERE u.id=$1 AND m.organization_id=$2 AND u.status='active' AND (f.status='active' OR NOT $3) AND m.status='active' AND o.status='active' AND EXISTS(SELECT 1 FROM memberships om JOIN staff ofc ON ofc.user_id=om.user_id WHERE om.organization_id=o.id AND om.status='active' AND ofc.role='owner' AND ofc.status='active') AND (f.role='owner' OR f.products='[]'::jsonb OR f.products ? 'signal')`,[input.userId,input.organizationId,input.enabled])).rows[0];
  assert(target,'有効な社員と会社を確認してください',403);
  if(input.enabled)assert(!(await db.query("SELECT 1 FROM audit_logs WHERE action='staff.credential_recovery' AND target=$1",[target.id])).rowCount||(await db.query('SELECT 1 FROM credentials WHERE user_id=$1 AND revoked_at IS NULL',[target.id])).rowCount,'新しい端末の登録完了を確認してからSignalを再開してください',409);
  assert(!(actor.user_id===target.id&&!input.enabled),'自分のSignal連携は停止できません',403);
  const before=(await db.query('SELECT * FROM signal_login_access WHERE user_id=$1 FOR UPDATE',[target.id])).rows[0];
  assert((before?.revision||0)===input.revision,'設定が変更されています 再読み込みしてください',409);
  assert(!before?.signal_subject||!uid||before.signal_subject===uid,'対応済みのSignal IDは上書きできません',409);
  const requested=before?.signal_subject||uid||null;
  const operation=before?.sync_status==='failed'&&before.enabled===input.enabled&&before.requested_signal_subject===requested?before.operation_id:randomUUID();
  const state=(await db.query(`INSERT INTO signal_login_access(user_id,organization_id,enabled,requested_signal_subject,operation_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id) DO UPDATE SET enabled=$3,requested_signal_subject=$4,organization_id=$2,operation_id=$5,sync_status='pending',revision=signal_login_access.revision+1,updated_at=now() RETURNING *`,[target.id,input.organizationId,input.enabled,requested,operation])).rows[0];
  try{
   const remote=await sync(actor.user_id,actor.auth_at,{operationId:operation,organizationId:input.organizationId,subject:target.id,name:target.name,email:target.email,enabled:input.enabled,...(requested?{signalSubject:requested}:{})});
   await db.query("UPDATE signal_login_access SET signal_subject=$2,sync_status='ready',updated_at=now() WHERE user_id=$1",[target.id,remote.signalSubject]);
   if(input.enabled)await db.query("INSERT INTO product_roles(membership_id,product,role) VALUES($1,'signal','owner') ON CONFLICT(membership_id,product) DO UPDATE SET role='owner'",[target.membership_id]);
  }catch(e){failure=e;await db.query("UPDATE signal_login_access SET sync_status='failed',updated_at=now() WHERE user_id=$1",[target.id]);}
  await db.query("INSERT INTO audit_logs(action,user_id,organization_id,target,product_id,before_value,after_value) VALUES('staff.signal_identity_changed',$1,$2,$3,'signal',$4,$5)",[actor.user_id,input.organizationId,target.id,JSON.stringify(before||null),JSON.stringify({enabled:input.enabled,operationId:operation,status:failure?'failed':'ready',requestedSignalSubject:requested,reason:input.reason})]);
  return {ok:!failure};
 });
 if(failure)throw failure;return result;
}
export async function inviteEmployee(actor:Staff,input:Record<string,any>,services={send:sendInvitation,configure:configureSignalLogin}){
 authorizeStaff(actor,'staff');requireStaffFresh(actor);
 const email=String(input.email||'').trim().toLowerCase(),name=String(input.name||'').trim();
 assert(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&email.length<=254&&name.length>0&&name.length<=100&&uuid(input.organizationId),'名前・メール・会社を確認してください');
 assert(['owner','manager','support','viewer'].includes(input.role),'社員権限を確認してください');
 assert(typeof input.signalAdmin==='boolean','Signalの権限設定を確認してください');
 const products=input.products;assert(Array.isArray(products)&&products.every(p=>typeof p==='string')&&new Set(products).size===products.length&&products.length<=100,'担当プロダクトを確認してください');
 assert(input.role!=='owner'||products.length===0,'ownerは全プロダクトを管理します');
 assert((await query('SELECT count(*)::int AS n FROM products WHERE id=ANY($1::text[])',[products])).rows[0].n===products.length,'プロダクトを確認してください');
 assert(!input.signalAdmin||input.role==='owner'||products.length===0||products.includes('signal'),'Signalの担当権限が必要です');
 const token=secret(),userId=randomUUID();
 const org=await transaction(async db=>{
  const org=(await db.query("SELECT o.id,o.name FROM organizations o WHERE o.id=$1 AND o.status='active' AND EXISTS(SELECT 1 FROM memberships m JOIN staff f ON f.user_id=m.user_id WHERE m.organization_id=o.id AND m.status='active' AND f.role='owner' AND f.status='active')",[input.organizationId])).rows[0];assert(org,'会社が見つかりません',404);
  assert(!(await db.query('SELECT 1 FROM users WHERE email=$1',[email])).rowCount,'このメールは登録済みです 社員一覧から設定してください',409);
  await db.query('INSERT INTO users(id,name,email) VALUES($1,$2,$3)',[userId,name,email]);
  const m=(await db.query('INSERT INTO memberships(organization_id,user_id) VALUES($1,$2) RETURNING id',[org.id,userId])).rows[0];
  await db.query('INSERT INTO staff(user_id,role,products) VALUES($1,$2,$3)',[userId,input.role,JSON.stringify(products)]);
  if(input.signalAdmin)await db.query("INSERT INTO product_roles(membership_id,product,role) VALUES($1,'signal','owner')",[m.id]);
  await db.query('INSERT INTO invitations(organization_id,email,name,roles,token_hash,invited_by,reset_user_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[org.id,email,name,JSON.stringify(input.signalAdmin?{signal:'owner'}:{}),hash(token),actor.user_id,userId]);
  await db.query("INSERT INTO audit_logs(action,user_id,organization_id,target,after_value) VALUES('staff.employee_invited',$1,$2,$3,$4)",[actor.user_id,org.id,userId,JSON.stringify({name,email,role:input.role,products,signalAdmin:Boolean(input.signalAdmin)})]);return org;
 });
 let signalReady=!input.signalAdmin;
 if(input.signalAdmin)try{await services.configure(actor,{userId,organizationId:org.id,enabled:true,revision:0,reason:'社員の招待に伴うSignal管理者登録'});signalReady=true;}catch{/* The roster exposes retry; still deliver the staff invitation */}
 try{await services.send(email,name,org.name,`${origin}/invite#token=${token}`,{staff:true,signal:Boolean(input.signalAdmin&&signalReady)});}catch{await query('UPDATE invitations SET revoked_at=now(),delivery_failed=true WHERE token_hash=$1',[hash(token)]);throw new HttpError(502,'社員は作成されましたが招待メールを送信できませんでした 一覧から再送してください');}
 return {ok:true,userId,signalReady};
}
export async function reinviteEmployee(actor:Staff,input:Record<string,any>,send=sendInvitation){
 authorizeStaff(actor,'staff');requireStaffFresh(actor);assert(uuid(input.userId),'社員を確認してください');
 const token=secret();const target=await transaction(async db=>{
  const t=(await db.query(`SELECT u.*,m.organization_id,o.name AS organization_name,m.is_admin,EXISTS(SELECT 1 FROM signal_login_access a WHERE a.user_id=u.id AND a.enabled AND a.sync_status='ready') AS signal_enabled FROM users u JOIN staff f ON f.user_id=u.id JOIN memberships m ON m.user_id=u.id JOIN organizations o ON o.id=m.organization_id WHERE u.id=$1 AND u.status='active' AND f.status='active' AND m.status='active' AND o.status='active' ORDER BY m.organization_id LIMIT 1`,[input.userId])).rows[0];assert(t,'有効な社員が見つかりません',404);
  // Credential recovery uses the existing dedicated reset flow, never an invitation resend
  assert(!(await db.query('SELECT 1 FROM credentials WHERE user_id=$1 AND revoked_at IS NULL',[t.id])).rowCount,'登録済みの端末があります 鍵の再設定から操作してください',409);
  const roles=Object.fromEntries((await db.query('SELECT p.product,p.role FROM product_roles p JOIN memberships m ON m.id=p.membership_id WHERE m.organization_id=$1 AND m.user_id=$2',[t.organization_id,t.id])).rows.map(r=>[r.product,r.role]));
  await db.query('UPDATE invitations SET revoked_at=now() WHERE email=$1 AND used_at IS NULL',[t.email]);
  await db.query('INSERT INTO invitations(organization_id,email,name,is_admin,roles,token_hash,invited_by,reset_user_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[t.organization_id,t.email,t.name,t.is_admin,JSON.stringify(roles),hash(token),actor.user_id,t.id]);
  await db.query("INSERT INTO audit_logs(action,user_id,organization_id,target) VALUES('staff.employee_reinvited',$1,$2,$3)",[actor.user_id,t.organization_id,t.id]);return t;
 });
 try{await send(target.email,target.name,target.organization_name,`${origin}/invite#token=${token}`,{staff:true,signal:Boolean(target.signal_enabled)});}catch{await query('UPDATE invitations SET revoked_at=now(),delivery_failed=true WHERE token_hash=$1',[hash(token)]);throw new HttpError(502,'招待メールを送信できませんでした 再送してください');}
 return {ok:true};
}

export async function recoverEmployee(actor:Staff,input:Record<string,any>,services={send:sendInvitation,sync:syncSignalIdentity}){
 authorizeStaff(actor,'staff');requireStaffFresh(actor);
 assert(uuid(input.userId)&&uuid(input.organizationId),'社員と会社を確認してください');
 assert(actor.user_id!==input.userId,'自分の鍵は復旧できません 別のownerに依頼してください',403);
 const reason=typeof input.reason==='string'?input.reason.trim():'';
 assert(input.identityVerified===true&&reason.length>0&&reason.length<=500,'別の連絡手段で本人を確認し、復旧理由を入力してください');
 const token=secret();let signalStopped=true;
 const target=await transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,487003))',[input.userId]);
  const t=(await db.query(`SELECT u.id,u.name,u.email,m.organization_id,m.is_admin,o.name AS organization_name FROM users u JOIN staff f ON f.user_id=u.id JOIN memberships m ON m.user_id=u.id JOIN organizations o ON o.id=m.organization_id WHERE u.id=$1 AND m.organization_id=$2 AND u.status='active' AND f.status='active' AND m.status='active' AND o.status='active' AND EXISTS(SELECT 1 FROM memberships om JOIN staff ofc ON ofc.user_id=om.user_id WHERE om.organization_id=o.id AND om.status='active' AND ofc.role='owner' AND ofc.status='active')`,[input.userId,input.organizationId])).rows[0];
  assert(t,'有効な社員と会社を確認してください',404);
  await revokeAuthentication(db,t.id);
  const roles=Object.fromEntries((await db.query('SELECT p.product,p.role FROM product_roles p JOIN memberships m ON m.id=p.membership_id WHERE m.organization_id=$1 AND m.user_id=$2',[t.organization_id,t.id])).rows.map(r=>[r.product,r.role]));
  const access=(await db.query('SELECT * FROM signal_login_access WHERE user_id=$1 FOR UPDATE',[t.id])).rows[0];
  if(access){
   const operation=randomUUID(),subject=access.signal_subject||access.requested_signal_subject;
   await db.query("UPDATE signal_login_access SET enabled=false,sync_status='pending',operation_id=$2,revision=revision+1,updated_at=now() WHERE user_id=$1",[t.id,operation]);
   try{
    const remote=await services.sync(actor.user_id,actor.auth_at,{operationId:operation,organizationId:access.organization_id,subject:t.id,name:t.name,email:t.email,enabled:false,...(subject?{signalSubject:subject}:{})});
    await db.query("UPDATE signal_login_access SET signal_subject=$2,sync_status='ready' WHERE user_id=$1",[t.id,remote.signalSubject]);
   }catch{signalStopped=false;await db.query("UPDATE signal_login_access SET sync_status='failed' WHERE user_id=$1",[t.id]);}
  }
  await db.query('UPDATE invitations SET revoked_at=now() WHERE email=$1 AND used_at IS NULL',[t.email]);
  await db.query('INSERT INTO invitations(organization_id,email,name,is_admin,roles,token_hash,invited_by,reset_user_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[t.organization_id,t.email,t.name,t.is_admin,JSON.stringify(roles),hash(token),actor.user_id,t.id]);
  await db.query("INSERT INTO audit_logs(action,user_id,organization_id,target,after_value) VALUES('staff.credential_recovery',$1,$2,$3,$4)",[actor.user_id,t.organization_id,t.id,JSON.stringify({reason,identityVerified:true,signalStopped})]);
  return t;
 });
 try{await services.send(target.email,target.name,target.organization_name,`${origin}/invite#token=${token}`,{staff:true,signal:false,recovery:true});}
 catch{await query('UPDATE invitations SET revoked_at=now(),delivery_failed=true WHERE token_hash=$1',[hash(token)]);throw new HttpError(502,'古い鍵とkagimoのログイン状態を停止しましたが、復旧メールを送信できませんでした 招待を再送し、Signalの停止状態も確認してください');}
 return {ok:true,signalStopped};
}
