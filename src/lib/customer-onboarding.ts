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
 a.enabled,a.sync_status,a.revision,a.signal_subject IS NOT NULL AS linked,
 (SELECT jsonb_build_object('used_at',i.used_at,'expires_at',i.expires_at,'delivery_failed',i.delivery_failed,'revoked_at',i.revoked_at) FROM invitations i WHERE i.reset_user_id=u.id AND i.organization_id=m.organization_id ORDER BY i.created_at DESC LIMIT 1) AS invitation
 FROM memberships m JOIN users u ON u.id=m.user_id JOIN product_roles p ON p.membership_id=m.id AND p.product='signal'
 LEFT JOIN signal_login_access a ON a.user_id=u.id AND a.organization_id=m.organization_id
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
 const account=await transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,487005))',[email]);
  const org=(await db.query("SELECT id FROM organizations WHERE id=$1 AND status='active'",[input.organizationId])).rows[0];assert(org,'有効な会社が見つかりません',404);
  let user=(await db.query('SELECT * FROM users WHERE email=$1 FOR UPDATE',[email])).rows[0];
  const pending=(await db.query("SELECT * FROM invitations WHERE email=$1 AND organization_id=$2 AND is_admin AND used_at IS NULL AND (revoked_at IS NULL OR delivery_failed) ORDER BY created_at DESC LIMIT 1 FOR UPDATE",[email,org.id])).rows[0];
  assert(!(await db.query('SELECT 1 FROM invitations WHERE email=$1 AND organization_id<>$2 AND used_at IS NULL AND revoked_at IS NULL AND expires_at>now()',[email,org.id])).rowCount,'別会社への招待があります。所属会社を確認してください',409);
  let created=false;
  if(!user){
   assert(pending||!(await db.query('SELECT 1 FROM invitations WHERE email=$1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at>now()',[email])).rowCount,'このメールには有効な招待があります',409);
   const inserted=await db.query('INSERT INTO users(id,name,email) VALUES($1,$2,$3) ON CONFLICT(email) DO NOTHING RETURNING *',[randomUUID(),pending?.name||name,email]);
   created=Boolean(inserted.rowCount);user=inserted.rows[0]||(await db.query('SELECT * FROM users WHERE email=$1 FOR UPDATE',[email])).rows[0];
  }
  assert(user?.status==='active','停止中のアカウントには発行できません',409);
  assert(!(await db.query('SELECT 1 FROM staff WHERE user_id=$1',[user.id])).rowCount,'MOGCIA社員は社員管理画面から設定してください',403);
  assert(!(await db.query('SELECT 1 FROM memberships WHERE user_id=$1 AND organization_id<>$2',[user.id,org.id])).rowCount,'別会社のアカウントには発行できません',409);
  let member=(await db.query('SELECT * FROM memberships WHERE user_id=$1 AND organization_id=$2',[user.id,org.id])).rows[0];
  assert(created||member?.status==='active','この会社の有効な利用者を確認してください',409);
  const existing=(await db.query('SELECT * FROM signal_login_access WHERE user_id=$1 FOR UPDATE',[user.id])).rows[0];
  assert(!existing||existing.organization_id===org.id,'会社の対応付けが異なります',409);
  // Reuse only an existing company administrator or our unprovisioned customer identity.
  assert(created||member.is_admin||existing,'この会社の管理者の登録状態を確認してください',409);
  assert(!existing?.signal_subject||existing.sync_status==='ready'&&existing.enabled,'発行済みアカウントは一覧のSignal設定から操作してください',409);
  if(!member)member=(await db.query('INSERT INTO memberships(organization_id,user_id,is_admin) VALUES($1,$2,$3) RETURNING *',[org.id,user.id,Boolean(pending)])).rows[0];
  const role=pending?.roles?.signal||input.role;
  assert(['owner','editor','approver','viewer'].includes(role),'登録済みの権限を確認してください',409);
  await db.query("INSERT INTO product_roles(membership_id,product,role) VALUES($1,'signal',$2) ON CONFLICT DO NOTHING",[member.id,role]);
  await db.query('INSERT INTO signal_login_access(user_id,organization_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[user.id,org.id]);
  // Any old invitation now targets the same stable identity. No keys are reset.
  if(pending)await db.query('UPDATE invitations SET reset_user_id=$2 WHERE id=$1',[pending.id,user.id]);
  const state=(await db.query('SELECT * FROM signal_login_access WHERE user_id=$1',[user.id])).rows[0];
  await db.query("INSERT INTO audit_logs(action,user_id,organization_id,target,product_id,after_value) VALUES('staff.customer_created',$1,$2,$3,'signal',$4)",[actor.user_id,org.id,user.id,JSON.stringify({reused:!created})]);
  return {userId:user.id as string,revision:state.revision as number,ready:state.sync_status==='ready'&&state.enabled};
 });
 if(!account.ready)try{await services.configure(actor,{userId:account.userId,organizationId:input.organizationId,enabled:true,revision:account.revision,reason:'お客さまのSignalアカウント発行'});}catch{return {ok:false,userId:account.userId,signalReady:false,mailSent:false,registered:false};}
 const invitation=await sendCustomerInvitation(actor,{userId:account.userId,organizationId:input.organizationId},services.send,true);
 return {ok:true,userId:account.userId,signalReady:true,mailSent:!invitation.alreadyRegistered,registered:invitation.alreadyRegistered};
}

export async function sendCustomerInvitation(actor:StaffIdentity,input:Input,send=sendInvitation,allowRegistered=false){
 authorize(actor);assert(uuid(input.userId)&&uuid(input.organizationId),'利用者と会社を確認してください');
 const token=secret();
 const target=await transaction(async db=>{
  await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[input.userId]);
  const t=(await db.query(`SELECT u.id,u.name,u.email,o.id AS organization_id,o.name AS organization_name,p.role,m.is_admin FROM users u JOIN memberships m ON m.user_id=u.id JOIN organizations o ON o.id=m.organization_id JOIN product_roles p ON p.membership_id=m.id AND p.product='signal' JOIN signal_login_access a ON a.user_id=u.id AND a.organization_id=o.id
  WHERE u.id=$1 AND o.id=$2 AND u.status='active' AND m.status='active' AND o.status='active' AND a.enabled AND a.sync_status='ready' AND NOT EXISTS(SELECT 1 FROM staff WHERE user_id=u.id)`,[input.userId,input.organizationId])).rows[0];
  assert(t,'Signalの発行を完了してから招待してください',409);
  const registered=Boolean((await db.query('SELECT 1 FROM credentials WHERE user_id=$1 AND revoked_at IS NULL',[t.id])).rowCount);
  if(registered&&allowRegistered)return {...t,alreadyRegistered:true};
  assert(!registered,'パスキー登録済みです 招待の再送は不要です',409);
  await db.query('UPDATE invitations SET revoked_at=now() WHERE email=$1 AND used_at IS NULL',[t.email]);
  await db.query('INSERT INTO invitations(organization_id,email,name,roles,token_hash,invited_by,reset_user_id,is_admin) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[t.organization_id,t.email,t.name,JSON.stringify({signal:t.role}),hash(token),actor.user_id,t.id,t.is_admin]);
  await db.query("INSERT INTO audit_logs(action,user_id,organization_id,target,product_id) VALUES('staff.customer_invited',$1,$2,$3,'signal')",[actor.user_id,t.organization_id,t.id]);return {...t,alreadyRegistered:false};
 });
 if(target.alreadyRegistered)return {ok:true,alreadyRegistered:true};
 try{await send(target.email,target.name,target.organization_name,`${origin}/invite#token=${token}`,{signal:true});}
 catch{await query('UPDATE invitations SET revoked_at=now(),delivery_failed=true WHERE token_hash=$1',[hash(token)]);throw new HttpError(502,'アカウントは発行済みですが招待メールを送信できませんでした 一覧から再送してください');}
 return {ok:true,alreadyRegistered:false};
}
