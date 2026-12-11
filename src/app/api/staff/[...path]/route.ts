import {dispatchLogoutJobs} from '@/lib/backchannel-logout';
import {staffAccount} from '@/lib/staff-account';
import {authenticationOptions,finishAuthentication} from '@/lib/webauthn';
import {listProducts,productDetail,createIntegration,rotateIntegrationSecret,syncProduct,contractMembers,liveProductUsage} from '@/lib/staff-products';
import {revokeExternalGrants} from '@/lib/external-access';
import {createCustomerCompany} from '@/lib/company-onboarding';
import {listSignalWorkspaces,connectSignalWorkspace} from '@/lib/signal-workspaces';
import {customerAccounts,inviteCustomer,configureCustomerSignal,sendCustomerInvitation} from '@/lib/customer-onboarding';
import {inviteEmployee,reinviteEmployee,configureSignalLogin,recoverEmployee} from '@/lib/staff-onboarding';
import {flushWebhooks} from '@/lib/webhook-delivery';
import {rateLimit} from '@/lib/security';
import {authorizeStaff,staffScope,requireStaffFresh} from '@/lib/staff-policy';
import {staffOrganization} from '@/lib/staff-organizations';
import {enqueueContractWebhook} from '@/lib/contract-webhooks';
import {boundedJson} from '@/lib/request-body';
import {NextRequest,NextResponse} from 'next/server';
import {cookies} from 'next/headers';
import {query,transaction} from '@/lib/db';
import {assert,hash,secret,HttpError,origin} from '@/lib/core';
import {adminOrigin,staffSession} from '@/lib/staff-auth';
import {validateLimits} from '@/lib/contracts';
import {sendInvitation} from '@/lib/mail';
import {operationsStatus} from '@/lib/operations';
import {readSignalManagement} from '@/lib/signal-management';
export const dynamic='force-dynamic';
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'no-store'}});
const uuid=/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
function id(value:unknown){assert(typeof value==='string'&&uuid.test(value),'IDを確認してください');return value;}
function text(value:unknown,max=1000){assert(typeof value==='string'&&value.length<=max,'入力を確認してください');return value.trim();}
function date(value:unknown,optional=false){if(optional&&(value===null||value===''))return null;assert(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value,'日付を確認してください');return value;}
async function handle(req:NextRequest){
 assert(process.env.NODE_ENV!=='production'||req.headers.get('host')===new URL(adminOrigin).host,'見つかりません',404);
 if(req.method==='POST')assert(req.headers.get('origin')===adminOrigin,'送信元を確認できません',403);
 const path=req.nextUrl.pathname.slice('/api/staff/'.length).split('/');
 const body=req.method==='POST'?await boundedJson(req):{};
 assert(body&&typeof body==='object'&&!Array.isArray(body)&&JSON.stringify(body).length<100000,'入力が大きすぎます');
 if(path[0]==='exchange'&&req.method==='POST'){
  assert(typeof body.token==='string'&&body.token.length<=100,'本人確認が必要です',401);
  const token=secret();await transaction(async db=>{
   const row=(await db.query(`DELETE FROM staff_exchanges WHERE token_hash=$1 AND expires_at>now() RETURNING *`,[hash(body.token)])).rows[0];assert(row,'確認の有効期限が切れました',401);
   assert((await db.query(`SELECT 1 FROM staff f JOIN users u ON u.id=f.user_id JOIN credentials c ON c.user_id=u.id WHERE f.user_id=$1 AND c.id=$2 AND f.status='active' AND f.role IN ('owner','manager','support','viewer') AND u.status='active' AND c.revoked_at IS NULL`,[row.user_id,row.credential_id])).rowCount,'利用できません',403);
   assert(Date.now()-new Date(row.auth_at).getTime()<600000,'もう一度本人確認してください',401);
   await db.query('INSERT INTO staff_sessions(token_hash,user_id,credential_id,auth_at) VALUES($1,$2,$3,$4)',[hash(token),row.user_id,row.credential_id,row.auth_at]);
  });
  (await cookies()).set('kg_staff',token,{httpOnly:true,secure:adminOrigin.startsWith('https:'),sameSite:'strict',path:'/',maxAge:14400});return json({ok:true});
 }
 if(path[0]==='account')return json(await staffAccount(path.slice(1),req.method,body));
 const s=await staffSession(false,false,path[0]!=='me');const scope=staffScope(s);
 if(path[0]==='products'){
  if(req.method==='GET'&&path[2]==='usage')return json(await liveProductUsage(s,path[1],id(req.nextUrl.searchParams.get('organizationId'))));
  if(req.method==='GET')return json(path[1]?await productDetail(s,path[1]):await listProducts(s));
  assert(path.length===3&&path[2]==='sync','見つかりません',404);return json(await syncProduct(s,path[1]));
 }
 if(path[0]==='integrations'){
  authorizeStaff(s,'staff');
  if(req.method==='GET')return json((await query('SELECT p.id,p.name,p.connection_type,p.status,c.config,o.client_id,o.redirect_uris,o.scopes,o.backchannel_logout_uri FROM products p LEFT JOIN product_connections c ON c.product_id=p.id LEFT JOIN oidc_clients o ON o.product_id=p.id ORDER BY p.name')).rows);
  if(path.length===1)return json(await createIntegration(s,body),201);
  if(path.length===3&&path[2]==='rotate')return json(await rotateIntegrationSecret(s,path[1]));
  if(path.length===3&&path[2]==='test'){requireStaffFresh(s);return json(await syncProduct(s,path[1]));}
  throw new HttpError(404,'見つかりません');
 }
 if(path[0]==='contract-members'){assert(path.length===2,'見つかりません',404);const result=await contractMembers(s,id(path[1]),req.method==='POST'?body:undefined);if(req.method==='POST')await dispatchLogoutJobs().catch(()=>{});return json(result);}
 const record=async(action:string,org:string|null,target:string|null,before:unknown=null,after:unknown=null)=>{await query('INSERT INTO audit_logs(action,user_id,organization_id,target,before_value,after_value) VALUES($1,$2,$3,$4,$5,$6)',[action,s.user_id,org,target,JSON.stringify(before),JSON.stringify(after)]);};
 if(path[0]==='operations'){assert(s.role==='owner','この操作はownerだけが実行できます',403);assert(req.method==='GET','対応していません',405);return json(await operationsStatus());}
 if(path[0]==='me')return json({name:s.name,role:s.role,products:s.products,authAt:s.auth_at,loginURL:`${origin}/login?intent=staff`});
 if(path[0]==='signal'&&path[1]==='organizations'&&path.length<=3){
  authorizeStaff(s,'read','signal');
  const detail=Boolean(path[2]);assert(req.method===(detail?'GET':'POST'),'この操作には対応していません',405);
  let ids:string[];
  if(detail)ids=[id(path[2])];
  else{assert(Object.keys(body).every(key=>key==='organizationIds')&&Array.isArray(body.organizationIds)&&body.organizationIds.length<=200,'会社の指定を確認してください');ids=body.organizationIds.map(id);assert(new Set(ids).size===ids.length,'会社の指定が重複しています');}
  const allowed=(await query(`SELECT o.id FROM organizations o WHERE o.id=ANY($1::uuid[]) AND ($2::text[] IS NULL OR EXISTS(SELECT 1 FROM subscriptions v WHERE v.organization_id=o.id AND v.product_id='signal') OR EXISTS(SELECT 1 FROM organization_contract_integrations v WHERE v.organization_id=o.id AND v.product_id='signal'))`,[ids,scope])).rows;
  assert(allowed.length===ids.length,'会社が見つかりません',404);
  await rateLimit(`staff-signal-read:${s.user_id}`,60,60);
  const result=await readSignalManagement(s.user_id,allowed.map(o=>o.id),detail);
  await query("INSERT INTO audit_logs(action,user_id,organization_id,product_id,after_value) VALUES('staff.signal_viewed',$1,$2,'signal',$3)",[s.user_id,detail?ids[0]:null,JSON.stringify({organizationIds:ids,status:result.status,requestIds:result.requestIds})]);
  return json(result);
 }
 if(path[0]==='logout'&&req.method==='POST'){await query('UPDATE staff_sessions SET revoked_at=now() WHERE id=$1',[s.id]);(await cookies()).delete('kg_staff');return json({ok:true});}
 if(path[0]==='catalog')return json({products:(await query('SELECT id,name,admin_url,status FROM products WHERE ($1::text[] IS NULL OR id=ANY($1)) ORDER BY name',[scope])).rows,definitions:(await query('SELECT * FROM entitlement_definitions WHERE ($1::text[] IS NULL OR product_id=ANY($1)) ORDER BY sort_order,key',[scope])).rows,plans:(await query('SELECT * FROM plans WHERE ($1::text[] IS NULL OR product_id=ANY($1)) ORDER BY name',[scope])).rows});
 if(path[0]==='plans'){
  if(req.method==='POST'){
   authorizeStaff(s,'plans');const product=text(body.productId,100),name=text(body.name,100);assert(name,'プラン名を入力してください');
   const definitions=(await query('SELECT key FROM entitlement_definitions WHERE product_id=$1',[product])).rows;assert(definitions.length,'上限項目が未登録のプロダクトです');
   let defaults;try{defaults=validateLimits(body.defaultLimits,definitions.map(d=>d.key));}catch(e){throw new HttpError(400,(e as Error).message);}
   assert(typeof body.isActive==='boolean','プランの状態を確認してください');
   await transaction(async db=>{
    const before=body.id?(await db.query('SELECT * FROM plans WHERE id=$1 AND product_id=$2 FOR UPDATE',[id(body.id),product])).rows[0]:null;
    if(body.id){assert(before,'プランが見つかりません',404);assert(before.revision===body.revision,'プランが変更されています 再読み込みしてください',409);}
    const after=before?(await db.query('UPDATE plans SET name=$2,default_limits=$3,is_active=$4,revision=revision+1 WHERE id=$1 RETURNING *',[before.id,name,JSON.stringify(defaults),body.isActive])).rows[0]:(await db.query('INSERT INTO plans(product_id,name,default_limits,is_active) VALUES($1,$2,$3,$4) RETURNING *',[product,name,JSON.stringify(defaults),body.isActive])).rows[0];
    await db.query("INSERT INTO audit_logs(action,user_id,target,product_id,before_value,after_value) VALUES('staff.plan_updated',$1,$2,$3,$4,$5)",[s.user_id,after.id,product,JSON.stringify(before||null),JSON.stringify(after)]);
   });
  }
  return json((await query('SELECT * FROM plans WHERE ($1::text[] IS NULL OR product_id=ANY($1)) ORDER BY product_id,name',[scope])).rows);
 }
 if(path[0]==='signal-workspaces'&&path.length===1){
  authorizeStaff(s,'staff');
  if(req.method==='GET'){
   const organizationId=id(req.nextUrl.searchParams.get('organizationId'));
   if(process.env.SIGNAL_WORKSPACE_MANAGEMENT_ENABLED!=='1')return json({enabled:false,operatorAccessEnabled:process.env.SIGNAL_OPERATOR_ACCESS_ENABLED==='1',organizationId,current:null,items:[],nextCursor:null});
   requireStaffFresh(s);await rateLimit(`staff-workspaces-read:${s.user_id}`,60,60);
   return json({enabled:true,operatorAccessEnabled:process.env.SIGNAL_OPERATOR_ACCESS_ENABLED==='1',...await listSignalWorkspaces(s,organizationId,text(req.nextUrl.searchParams.get('search')||'',200),req.nextUrl.searchParams.get('after')||undefined)});
  }
  assert(req.method==='POST','対応していません',405);requireStaffFresh(s);
  assert(process.env.SIGNAL_WORKSPACE_MANAGEMENT_ENABLED==='1','Signalの作業場所の接続設定は準備中です',503);
  await rateLimit(`staff-workspaces-write:${s.user_id}`,20,3600);
  return json(await connectSignalWorkspace(s,body));
 }
 if(path[0]==='customers'){
  authorizeStaff(s,'staff');
  if(req.method==='GET'&&!path[1])return json({enabled:process.env.SIGNAL_CUSTOMER_IDENTITY_ENABLED==='1',customers:await customerAccounts(s,id(req.nextUrl.searchParams.get('organizationId')))});
  assert(req.method==='POST','対応していません',405);requireStaffFresh(s);
  assert(process.env.SIGNAL_CUSTOMER_IDENTITY_ENABLED==='1','Signalのお客さまアカウント発行は接続準備中です',503);
  await rateLimit(`staff-customer:${s.user_id}`,20,3600);
  if(path.length===2&&path[1]==='invite')return json(await inviteCustomer(s,body),201);
  if(path.length===2&&path[1]==='signal')return json(await configureCustomerSignal(s,body));
  if(path.length===2&&path[1]==='reinvite')return json(await sendCustomerInvitation(s,body));
  throw new HttpError(404,'見つかりません');
 }
 if(path[0]==='onboarding'){
  authorizeStaff(s,'staff');
  if(req.method==='POST'){
   requireStaffFresh(s);await rateLimit(`staff-onboarding:${s.user_id}`,20,3600);
   if(path[1]==='invite')return json(await inviteEmployee(s,body),201);
   if(path[1]==='reinvite')return json(await reinviteEmployee(s,body));
   if(path[1]==='recovery')return json(await recoverEmployee(s,body));
   if(path[1]==='signal')return json(await configureSignalLogin(s,body));
   throw new HttpError(404,'見つかりません');
  }
  assert(req.method==='GET'&&!path[1],'見つかりません',404);
  const employees=(await query(`SELECT f.*,u.name,u.email,
   EXISTS(SELECT 1 FROM credentials c WHERE c.user_id=u.id AND c.revoked_at IS NULL) AS registered,
   COALESCE((SELECT jsonb_agg(jsonb_build_object('id',o.id,'name',o.name)) FROM memberships m JOIN organizations o ON o.id=m.organization_id WHERE m.user_id=u.id AND m.status='active' AND o.status='active'),'[]') AS organizations,
   (SELECT jsonb_build_object('organization_id',a.organization_id,'enabled',a.enabled,'signal_subject',a.signal_subject,'requested_signal_subject',a.requested_signal_subject,'sync_status',a.sync_status,'revision',a.revision) FROM signal_login_access a WHERE a.user_id=u.id) AS signal,
   (SELECT jsonb_build_object('expires_at',i.expires_at,'used_at',i.used_at,'revoked_at',i.revoked_at,'delivery_failed',i.delivery_failed) FROM invitations i WHERE i.email=u.email ORDER BY i.created_at DESC LIMIT 1) AS invitation
   FROM staff f JOIN users u ON u.id=f.user_id ORDER BY u.name`)).rows;
  await record('staff.list_viewed',null,null);
  return json({employees,organizations:(await query("SELECT o.id,o.name FROM organizations o WHERE o.status='active' AND EXISTS(SELECT 1 FROM memberships m JOIN staff f ON f.user_id=m.user_id WHERE m.organization_id=o.id AND m.status='active' AND f.role='owner' AND f.status='active') ORDER BY o.name")).rows});
 }
 if(path[0]==='staff'){
  authorizeStaff(s,'staff');
  if(req.method==='POST'){
   await staffSession(true,true);if(!body.userId){const user=(await query("SELECT id FROM users WHERE lower(email)=$1 AND status='active'",[text(body.email,254).toLowerCase()])).rows[0];assert(user,'登録済みのkagimo. IDが見つかりません',404);body.userId=user.id;}assert((await query("SELECT 1 FROM users WHERE id=$1 AND status='active'",[id(body.userId)])).rowCount,'ユーザーが見つかりません',404);assert(['owner','manager','support','viewer'].includes(body.role)&&['active','suspended'].includes(body.status),'役割と状態を確認してください');
   const products=body.products??[];assert(Array.isArray(products)&&products.every(p=>typeof p==='string')&&new Set(products).size===products.length&&products.length<=100,'担当プロダクトを確認してください');assert(body.role!=='owner'||products.length===0,'ownerはすべてのプロダクトを管理します');assert(Number((await query('SELECT count(*) FROM products WHERE id=ANY($1::text[])',[products])).rows[0].count)===products.length,'未登録のプロダクトです');
   await transaction(async db=>{
    await db.query('LOCK TABLE staff IN SHARE ROW EXCLUSIVE MODE');const before=(await db.query('SELECT * FROM staff WHERE user_id=$1',[id(body.userId)])).rows[0];
    if(before?.role==='owner'&&before.status==='active'&&(body.role!=='owner'||body.status!=='active'))assert(Number((await db.query("SELECT count(*) FROM staff f JOIN users u ON u.id=f.user_id WHERE f.role='owner' AND f.status='active' AND u.status='active' AND f.user_id<>$1 AND EXISTS(SELECT 1 FROM credentials c WHERE c.user_id=f.user_id AND c.revoked_at IS NULL)",[body.userId])).rows[0].count)>0,'最後のownerは停止・変更できません',409);
    const after=(await db.query(`INSERT INTO staff(user_id,role,status,products) VALUES($1,$2,$3,$4) ON CONFLICT(user_id) DO UPDATE SET role=$2,status=$3,products=$4 RETURNING *`,[body.userId,body.role,body.status,JSON.stringify(products)])).rows[0];
    if(before&&(before.role!==after.role||before.status!==after.status||JSON.stringify(before.products)!==JSON.stringify(after.products))){await db.query('UPDATE staff_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL',[body.userId]);await db.query('DELETE FROM staff_exchanges WHERE user_id=$1',[body.userId]);}
    await db.query('INSERT INTO audit_logs(action,user_id,target,before_value,after_value) VALUES($1,$2,$3,$4,$5)',['staff.changed',s.user_id,body.userId,JSON.stringify(before||null),JSON.stringify(after)]);
   });
  }
  await record('staff.list_viewed',null,null);return json((await query('SELECT f.*,u.name,u.email FROM staff f JOIN users u ON u.id=f.user_id ORDER BY u.name')).rows);
 }
 if(path[0]==='audit'){
  const org=req.nextUrl.searchParams.get('organization');if(org)await staffOrganization(s,id(org));await record('staff.audit_viewed',org,null);
  return json((await query(`SELECT a.id,a.action,a.organization_id,a.target,a.created_at,a.before_value,a.after_value,u.name,o.name AS organization_name FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id LEFT JOIN organizations o ON o.id=a.organization_id WHERE a.action LIKE 'staff.%' AND ($1::uuid IS NULL OR a.organization_id=$1) AND ($2='owner' OR a.organization_id IS NOT NULL OR a.product_id IS NOT NULL) AND ($3::text[] IS NULL OR a.product_id=ANY($3) OR (a.product_id IS NULL AND (EXISTS(SELECT 1 FROM subscriptions v WHERE v.organization_id=a.organization_id AND v.product_id=ANY($3)) OR EXISTS(SELECT 1 FROM organization_contract_integrations v WHERE v.organization_id=a.organization_id AND v.product_id=ANY($3))))) ORDER BY a.created_at DESC LIMIT 200`,[org,s.role,scope])).rows);
 }
 if(path[0]==='organizations'&&!path[1]){
  if(req.method==='POST'){
   authorizeStaff(s,'companies');await rateLimit(`staff-invite:${s.user_id}`,20,3600);
   return json(await createCustomerCompany(s,body),201);
  }
  const search=text(req.nextUrl.searchParams.get('q')||'',200),product=req.nextUrl.searchParams.get('product')||'',status=req.nextUrl.searchParams.get('status')||'';
  if(product)authorizeStaff(s,'read',product);
  await record('staff.organizations_viewed',null,null);
  return json((await query(`SELECT o.*,COALESCE((SELECT jsonb_agg(jsonb_build_object('product_id',s.product_id,'status',s.status,'ends_on',s.ends_on,'near_limit',EXISTS(SELECT 1 FROM entitlements e JOIN usage_snapshots u ON u.organization_id=o.id AND u.product_id=e.product_id AND u.key=e.key AND u.received_at>now()-interval '5 minutes' WHERE e.subscription_id=s.id AND e."limit" IS NOT NULL AND u.value>=e."limit"*0.8))) FROM (SELECT DISTINCT ON(product_id) * FROM subscriptions WHERE organization_id=o.id AND ($4::text[] IS NULL OR product_id=ANY($4)) ORDER BY product_id,(status<>'ended') DESC,updated_at DESC) s),'[]') AS subscriptions FROM organizations o WHERE o.name ILIKE '%'||$1||'%' AND ($4::text[] IS NULL OR EXISTS(SELECT 1 FROM subscriptions v WHERE v.organization_id=o.id AND v.product_id=ANY($4)) OR EXISTS(SELECT 1 FROM organization_contract_integrations v WHERE v.organization_id=o.id AND v.product_id=ANY($4))) AND (($2='' AND $3='') OR EXISTS(SELECT 1 FROM subscriptions WHERE organization_id=o.id AND ($2='' OR product_id=$2) AND ($3='' OR status=$3) AND ($4::text[] IS NULL OR product_id=ANY($4)))) ORDER BY o.name LIMIT 200`,[search,product,status,scope])).rows);
 }
 if(path[0]==='organizations'&&path[1]){
  const orgId=id(path[1]);const org=await staffOrganization(s,orgId);
  if(req.method==='POST'){
   authorizeStaff(s,'companies');const name=text(body.name,200);assert(name,'会社名が必要です');await transaction(async db=>{const before=(await db.query('SELECT * FROM organizations WHERE id=$1 FOR UPDATE',[orgId])).rows[0];const after=(await db.query('UPDATE organizations SET name=$2,contact_name=$3,note=$4 WHERE id=$1 RETURNING *',[orgId,name,text(body.contact_name||'',200),text(body.note||'')])).rows[0];await db.query('INSERT INTO audit_logs(action,user_id,organization_id,target,before_value,after_value) VALUES($1,$2,$3,$3,$4,$5)',['staff.organization_updated',s.user_id,orgId,JSON.stringify(before),JSON.stringify(after)]);});
  }
  await record('staff.organization_viewed',orgId,orgId);
  return json({organization:(await query('SELECT * FROM organizations WHERE id=$1',[orgId])).rows[0],subscriptions:(await query(`SELECT s.*,p.name AS product_name,p.admin_url,pl.name AS plan_name,COALESCE((SELECT jsonb_agg(jsonb_build_object('key',e.key,'label',d.label,'unit',d.unit,'limit',e."limit",'usage',u.value,'reported_at',u.reported_at) ORDER BY d.sort_order) FROM entitlements e JOIN entitlement_definitions d ON d.product_id=e.product_id AND d.key=e.key LEFT JOIN usage_snapshots u ON u.organization_id=s.organization_id AND u.product_id=e.product_id AND u.key=e.key AND u.received_at>now()-interval '5 minutes' WHERE e.subscription_id=s.id),'[]') AS entitlements FROM subscriptions s JOIN products p ON p.id=s.product_id LEFT JOIN plans pl ON pl.id=s.plan_id WHERE s.organization_id=$1 AND ($2::text[] IS NULL OR s.product_id=ANY($2)) ORDER BY s.updated_at DESC`,[orgId,scope])).rows,members:(await query(`SELECT u.id,u.name,u.email,m.is_admin,m.status FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.organization_id=$1 ORDER BY m.is_admin DESC,u.name`,[orgId])).rows,invitations:(await query('SELECT id,name,email,expires_at,used_at,revoked_at,delivery_failed FROM invitations WHERE organization_id=$1 AND is_admin ORDER BY expires_at DESC',[orgId])).rows});
 }
 if(path[0]==='invite-admin'&&req.method==='POST'){
  authorizeStaff(s,'invite');requireStaffFresh(s);await rateLimit(`staff-invite:${s.user_id}`,20,3600);
  const orgId=id(body.organizationId),email=text(body.email,254).toLowerCase(),org=await staffOrganization(s,orgId);assert(org.status==='active','停止中の会社には招待できません',409);
  const registered=(await query(`SELECT u.id,u.name,u.email,m.id AS membership_id FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.organization_id=$1 AND m.is_admin AND m.status='active' AND u.status='active' AND u.email=$2`,[orgId,email])).rows[0];
  const pending=(await query('SELECT name,email,roles FROM invitations WHERE organization_id=$1 AND is_admin AND email=$2 AND used_at IS NULL AND (revoked_at IS NULL OR delivery_failed) ORDER BY expires_at DESC LIMIT 1',[orgId,email])).rows[0];
  assert(registered||pending,'会社の管理者が見つかりません',404);
  if(registered)assert(!(await query('SELECT 1 FROM staff WHERE user_id=$1',[registered.id])).rowCount,'MOGCIA社員の鍵は社員管理画面からownerが復旧してください',403);
  if(!registered)assert(!(await query('SELECT 1 FROM users WHERE email=$1',[email])).rowCount,'停止中または別会社のアカウントには招待できません',409);
  assert(process.env.RESEND_API_KEY,'メールの設定が必要です',503);
  const target=registered||pending,token=secret(),reason=text(body.reason||'管理者の再招待');
  const invitationRoles=registered?Object.fromEntries((await query('SELECT product,role FROM product_roles WHERE membership_id=$1',[registered.membership_id])).rows.map(r=>[r.product,r.role])):pending.roles;
  await transaction(async db=>{
   await db.query('UPDATE invitations SET revoked_at=now(),delivery_failed=false WHERE organization_id=$1 AND email=$2 AND used_at IS NULL',[orgId,email]);
   await db.query(`INSERT INTO invitations(organization_id,email,name,is_admin,roles,token_hash,invited_by,reset_user_id) VALUES($1,$2,$3,true,$4,$5,$6,$7)`,[orgId,email,target.name,JSON.stringify(invitationRoles),hash(token),s.user_id,registered?.id||null]);
   await db.query("INSERT INTO audit_logs(action,user_id,organization_id,target,after_value) VALUES('staff.admin_reinvited',$1,$2,$3,$4)",[s.user_id,orgId,email,JSON.stringify({email,reason,registered:Boolean(registered)})]);
  });
  try{await sendInvitation(email,target.name,org.name,`${origin}/invite#token=${token}`);}catch{await query('UPDATE invitations SET revoked_at=now(),delivery_failed=true WHERE token_hash=$1',[hash(token)]);throw new HttpError(502,'招待メールを送信できませんでした 再送してください');}
  return json({ok:true});
 }
 if(path[0]==='subscriptions'&&req.method==='POST'){
  const orgId=id(body.organizationId),product=text(body.productId,100);authorizeStaff(s,'contracts',product);await staffOrganization(s,orgId);
  assert(body.status===undefined||['active','trial'].includes(body.status),'契約の状態を確認してください');
  assert((await query("SELECT 1 FROM products WHERE id=$1 AND status<>'suspended'",[product])).rowCount,'接続テストが完了したプロダクトを選んでください',409);
  const definitions=(await query('SELECT key FROM entitlement_definitions WHERE product_id=$1',[product])).rows;
  const initialLimits=body.limits??(body.planId?(await query('SELECT default_limits FROM plans WHERE id=$1 AND product_id=$2',[id(body.planId),product])).rows[0]?.default_limits:undefined);
  let limits:Record<string,number|null>;try{limits=validateLimits(initialLimits,definitions.map(d=>d.key));}catch(e){throw new HttpError(400,(e as Error).message);}
  const starts=date(body.startsOn),ends=date(body.endsOn,true);assert(!ends||ends>=starts!,'終了日は開始日以降にしてください');
  if(body.planId)assert((await query('SELECT 1 FROM plans p WHERE p.id=$1 AND p.product_id=$2 AND (p.is_active OR EXISTS(SELECT 1 FROM subscriptions t WHERE t.id=$3 AND t.plan_id=p.id AND t.organization_id=$4 AND t.product_id=$2))',[id(body.planId),product,body.id?id(body.id):null,orgId])).rowCount,'プランを確認してください');
  const result=await transaction(async db=>{
   const before=body.id?(await db.query('SELECT * FROM subscriptions WHERE id=$1 AND organization_id=$2 AND product_id=$3 FOR UPDATE',[id(body.id),orgId,product])).rows[0]:null;
   if(body.id){assert(before,'契約が見つかりません',404);authorizeStaff(s,'contracts',before.product_id);assert(before.status!=='ended','終了した契約は変更できません',409);assert(before.revision===body.revision,'別の変更があります 再読み込みしてください',409);}
   const old=before?(await db.query('SELECT key,"limit" FROM entitlements WHERE subscription_id=$1',[before.id])).rows:[];
   const lower=old.some(e=>limits[e.key]!==null&&(e.limit===null||Number(limits[e.key])<Number(e.limit)))||Object.keys(limits).some(key=>key.endsWith("_accounts")&&limits[key]!==null&&!old.some(e=>e.key===key));
   const periodNarrowed=before&&(String(starts)>String(before.starts_on)||ends!==null&&(before.ends_on===null||ends<String(before.ends_on)));if(lower||periodNarrowed)requireStaffFresh(s);
   const usage=(await db.query('SELECT key,value FROM usage_snapshots WHERE organization_id=$1 AND product_id=$2',[orgId,product])).rows;
   const exceeds=usage.some(u=>limits[u.key]!==null&&Number(u.value)>Number(limits[u.key]));assert(!exceeds||body.confirmBelowUsage===true,'現在の使用数を下回ります 既存データを消さず新規追加を止めることを確認してください',409);
   const after=before?(await db.query('UPDATE subscriptions SET plan_id=$2,starts_on=$3,ends_on=$4,note=$5,updated_by=$6,updated_at=now(),revision=revision+1 WHERE id=$1 RETURNING *',[before.id,body.planId||null,starts,ends,text(body.note||''),s.user_id])).rows[0]:(await db.query('INSERT INTO subscriptions(organization_id,product_id,plan_id,starts_on,ends_on,note,updated_by,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[orgId,product,body.planId||null,starts,ends,text(body.note||''),s.user_id,body.status||'active'])).rows[0];
   await db.query('INSERT INTO organization_contract_integrations(organization_id,product_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[orgId,product]);
   for(const [key,value] of Object.entries(limits))await db.query('INSERT INTO entitlements(subscription_id,product_id,key,"limit") VALUES($1,$2,$3,$4) ON CONFLICT(subscription_id,key) DO UPDATE SET "limit"=$4',[after.id,product,key,value]);
   await db.query('INSERT INTO audit_logs(action,user_id,organization_id,target,before_value,after_value,product_id) VALUES($1,$2,$3,$4,$5,$6,$7)',['staff.subscription_updated',s.user_id,orgId,after.id,JSON.stringify(before?{...before,limits:Object.fromEntries(old.map(e=>[e.key,e.limit]))}:null),JSON.stringify({...after,limits}),product]);await enqueueContractWebhook(db,after);return after;
  });await flushWebhooks(result.id).catch(()=>{});return json(result);
 }
 if(path[0]==='subscription-state-options'&&req.method==='POST'){
  const contract=(await query('SELECT * FROM subscriptions WHERE id=$1',[id(body.id)])).rows[0];assert(contract,'契約が見つかりません',404);authorizeStaff(s,'contracts',contract.product_id);assert(contract.status!=='ended'&&contract.revision===body.revision,'契約が変更されています',409);
  return json(await authenticationOptions({staffUserId:s.user_id,terminateContractId:contract.id,contractRevision:contract.revision}));
 }
 if(path[0]==='subscription-state'&&req.method==='POST'){
  authorizeStaff(s,'contracts');assert(['active','suspended','ended'].includes(body.status),'状態を確認してください');const reason=text(body.reason);assert(reason,'理由を入力してください');
  if(body.status==='ended'){
   assert(body.response&&typeof body.response==='object','解約にはパスキーでもう一度本人確認してください',403);
   const proof=await finishAuthentication(body.response,adminOrigin);
   assert(proof.userId===s.user_id&&proof.context.staffUserId===s.user_id&&proof.context.terminateContractId===id(body.id)&&proof.context.contractRevision===body.revision,'この契約の本人確認をやり直してください',403);
  }else requireStaffFresh(s);
  await transaction(async db=>{
   const before=(await db.query('SELECT * FROM subscriptions WHERE id=$1 FOR UPDATE',[id(body.id)])).rows[0];assert(before,'契約が見つかりません',404);authorizeStaff(s,'contracts',before.product_id);assert(before.status!=='ended','終了した契約は再開できません',409);assert(before.revision===body.revision,'別の変更があります 再読み込みしてください',409);
   const after=(await db.query('UPDATE subscriptions SET status=$2,updated_by=$3,updated_at=now(),revision=revision+1 WHERE id=$1 RETURNING *',[before.id,body.status,s.user_id])).rows[0];
   if(body.status!=='active')await revokeExternalGrants(db as any,before.id);
   await db.query('INSERT INTO audit_logs(action,user_id,organization_id,target,before_value,after_value,product_id) VALUES($1,$2,$3,$4,$5,$6,$7)',['staff.subscription_state',s.user_id,before.organization_id,before.id,JSON.stringify(before),JSON.stringify({...after,reason}),before.product_id]);await enqueueContractWebhook(db,after);
  });await dispatchLogoutJobs().catch(()=>{});await flushWebhooks(body.id).catch(()=>{});return json({ok:true});
 }
 throw new HttpError(404,'見つかりません');
}
async function route(req:NextRequest){try{return await handle(req);}catch(e){if(e instanceof HttpError)return json({error:e.message,code:e.code},e.status);if((e as {code?:string}).code==='23505')return json({error:'同じプロダクトの契約がすでにあります'},409);return json({error:'処理を完了できませんでした'},500);}}
export const GET=route;export const POST=route;
