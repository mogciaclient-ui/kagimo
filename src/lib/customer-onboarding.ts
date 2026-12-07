import {listSignalWorkspaces} from './signal-workspaces';
import {randomUUID} from 'node:crypto';
import {query,transaction} from './db';
import {assert,hash,secret,origin,HttpError} from './core';
import {authorizeStaff,requireStaffFresh,type StaffIdentity} from './staff-policy';
import {sendInvitation} from './mail';
import {syncSignalCustomer} from './signal-identity-client';

const uuid=(v:unknown)=>typeof v==='string'&&/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(v);
type Input=Record<string,unknown>;
function authorize(actor:StaffIdentity){authorizeStaff(actor,'staff');requireStaffFresh(actor);}
export async function customerAccounts(actor:StaffIdentity,organizationId:string){
 authorizeStaff(actor,'staff');assert(uuid(organizationId),'会社を確認してください');
 return (await query(`SELECT u.id,u.name,u.email,u.status,p.role,
 EXISTS(SELECT 1 FROM credentials c WHERE c.user_id=u.id AND c.revoked_at IS NULL) AS registered,
 a.enabled,a.sync_status,a.revision,
 (SELECT jsonb_build_object('used_at',i.used_at,'expires_at',i.expires_at,'delivery_failed',i.delivery_failed,'revoked_at',i.revoked_at) FROM invitations i WHERE i.reset_user_id=u.id AND i.organization_id=m.organization_id ORDER BY i.created_at DESC LIMIT 1) AS invitation
 FROM memberships m JOIN users u ON u.id=m.user_id JOIN product_roles p ON p.membership_id=m.id AND p.product='signal'
 JOIN signal_login_access a ON a.user_id=u.id AND a.organization_id=m.organization_id
 WHERE m.organization_id=$1 AND NOT EXISTS(SELECT 1 FROM staff f WHERE f.user_id=u.id) ORDER BY u.name`,[organizationId])).rows;
}
export async function configureCustomerSignal(actor:StaffIdentity,input:Input,sync=syncSignalCustomer){
 authorize(actor);assert(uuid(input.userId)&&uuid(input.organizationId)&&typeof input.enabled==='boolean','利用者・会社・設定を確認してください');
 const enabled=input.enabled;
 const reason=typeof input.reason==='string'?input.reason.trim():'';assert(reason.length>0&&reason.length<=500,'変更理由を入力してください');
 let failure:unknown;
 await transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,487003))',[input.userId]);
  const target=(await db.query(`SELECT u.id,u.name,u.email,p.role FROM users u JOIN memberships m ON m.user_id=u.id JOIN organizations o ON o.id=m.organization_id JOIN product_roles p ON p.membership_id=m.id AND p.product='signal'
  WHERE u.id=$1 AND m.organization_id=$2 AND u.status='active' AND m.status='active' AND o.status='active'
  AND NOT EXISTS(SELECT 1 FROM staff WHERE user_id=u.id)
  AND NOT EXISTS(SELECT 1 FROM memberships other WHERE other.user_id=u.id AND other.organization_id<>m.organization_id)`,[input.userId,input.organizationId])).rows[0];
  assert(target,'この会社の有効なお客さまを確認してください',403);
  const before=(await db.query('SELECT * FROM signal_login_access WHERE user_id=$1 FOR UPDATE',[target.id])).rows[0];
  assert(before&&before.organization_id===input.organizationId,'会社の対応付けを確認してください',409);
  assert(before.revision===input.revision,'設定が変更されています 再読み込みしてください',409);
  const operation=before.sync_status==='failed'&&before.enabled===input.enabled?before.operation_id:randomUUID();
  await db.query("UPDATE signal_login_access SET enabled=$2,sync_status='pending',operation_id=$3,revision=revision+1,updated_at=now() WHERE user_id=$1",[target.id,input.enabled,operation]);
  try{
   const remote=await sync(actor.user_id,actor.auth_at,{operationId:operation,organizationId:String(input.organizationId),subject:target.id,name:target.name,email:target.email,role:target.role,enabled,...(before.signal_subject?{signalSubject:before.signal_subject}:{})});
   assert(!before.signal_subject||before.signal_subject===remote.signalSubject,'対応済みの本人IDは変更できません',409);
   await db.query("UPDATE signal_login_access SET signal_subject=$2,sync_status='ready',updated_at=now() WHERE user_id=$1",[target.id,remote.signalSubject]);
  }catch(error){failure=error;await db.query("UPDATE signal_login_access SET sync_status='failed',updated_at=now() WHERE user_id=$1",[target.id]);}
  await db.query("INSERT INTO audit_logs(action,user_id,organization_id,target,product_id,after_value) VALUES('staff.customer_signal_changed',$1,$2,$3,'signal',$4)",[actor.user_id,input.organizationId,target.id,JSON.stringify({enabled:input.enabled,status:failure?'failed':'ready',operationId:operation,reason})]);
 });
 if(failure)throw failure;return {ok:true};
}
export async function inviteCustomer(actor:StaffIdentity,input:Input,services={send:sendInvitation,configure:configureCustomerSignal}){
 authorize(actor);assert(uuid(input.organizationId),'会社を確認してください');
 const name=typeof input.name==='string'?input.name.trim():'',email=typeof input.email==='string'?input.email.trim().toLowerCase():'';
 assert(name.length>0&&name.length<=100&&email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),'名前・メールを確認してください');
 assert(typeof input.role==='string'&&['owner','editor','approver','viewer'].includes(input.role),'Signalの権限を確認してください');
 if(process.env.SIGNAL_WORKSPACE_MANAGEMENT_ENABLED==='1'){
  const connection=await listSignalWorkspaces(actor,String(input.organizationId));
  assert(connection.current,'先にこの会社とSignalの作業場所を接続してください',409);
 }
 const userId=randomUUID();
 await transaction(async db=>{
  const org=(await db.query("SELECT id FROM organizations WHERE id=$1 AND status='active'",[input.organizationId])).rows[0];assert(org,'有効な会社が見つかりません',404);
  assert(!(await db.query('SELECT 1 FROM users WHERE email=$1',[email])).rowCount,'このメールは登録済みです 既存アカウントを確認してください',409);
  assert(!(await db.query('SELECT 1 FROM invitations WHERE email=$1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at>now()',[email])).rowCount,'このメールには有効な招待があります',409);
  await db.query('INSERT INTO users(id,name,email) VALUES($1,$2,$3)',[userId,name,email]);
  const member=(await db.query('INSERT INTO memberships(organization_id,user_id,is_admin) VALUES($1,$2,false) RETURNING id',[org.id,userId])).rows[0];
  await db.query("INSERT INTO product_roles(membership_id,product,role) VALUES($1,'signal',$2)",[member.id,input.role]);
  await db.query('INSERT INTO signal_login_access(user_id,organization_id) VALUES($1,$2)',[userId,org.id]);
  await db.query("INSERT INTO audit_logs(action,user_id,organization_id,target,product_id,after_value) VALUES('staff.customer_created',$1,$2,$3,'signal',$4)",[actor.user_id,org.id,userId,JSON.stringify({role:input.role})]);
 });
 try{await services.configure(actor,{userId,organizationId:input.organizationId,enabled:true,revision:1,reason:'お客さまのSignalアカウント発行'});}catch{return {ok:false,userId,signalReady:false,mailSent:false};}
 await sendCustomerInvitation(actor,{userId,organizationId:input.organizationId},services.send);
 return {ok:true,userId,signalReady:true,mailSent:true};
}
export async function sendCustomerInvitation(actor:StaffIdentity,input:Input,send=sendInvitation){
 authorize(actor);assert(uuid(input.userId)&&uuid(input.organizationId),'利用者と会社を確認してください');
 const token=secret();
 const target=await transaction(async db=>{
  await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[input.userId]);
  const t=(await db.query(`SELECT u.id,u.name,u.email,o.id AS organization_id,o.name AS organization_name,p.role FROM users u JOIN memberships m ON m.user_id=u.id JOIN organizations o ON o.id=m.organization_id JOIN product_roles p ON p.membership_id=m.id AND p.product='signal' JOIN signal_login_access a ON a.user_id=u.id AND a.organization_id=o.id
  WHERE u.id=$1 AND o.id=$2 AND u.status='active' AND m.status='active' AND o.status='active' AND a.enabled AND a.sync_status='ready' AND NOT EXISTS(SELECT 1 FROM staff WHERE user_id=u.id)`,[input.userId,input.organizationId])).rows[0];
  assert(t,'Signalの発行を完了してから招待してください',409);
  assert(!(await db.query('SELECT 1 FROM credentials WHERE user_id=$1 AND revoked_at IS NULL',[t.id])).rowCount,'パスキー登録済みです 招待の再送は不要です',409);
  await db.query('UPDATE invitations SET revoked_at=now() WHERE email=$1 AND used_at IS NULL',[t.email]);
  await db.query('INSERT INTO invitations(organization_id,email,name,roles,token_hash,invited_by,reset_user_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[t.organization_id,t.email,t.name,JSON.stringify({signal:t.role}),hash(token),actor.user_id,t.id]);
  await db.query("INSERT INTO audit_logs(action,user_id,organization_id,target,product_id) VALUES('staff.customer_invited',$1,$2,$3,'signal')",[actor.user_id,t.organization_id,t.id]);return t;
 });
 try{await send(target.email,target.name,target.organization_name,`${origin}/invite#token=${token}`,{signal:true});}
 catch{await query('UPDATE invitations SET revoked_at=now(),delivery_failed=true WHERE token_hash=$1',[hash(token)]);throw new HttpError(502,'アカウントは発行済みですが招待メールを送信できませんでした 一覧から再送してください');}
 return {ok:true};
}
