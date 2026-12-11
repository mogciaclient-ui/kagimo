import {query,transaction} from './db';
import {assert,hash,secret,HttpError} from './core';
import {authorizeStaff,staffScope,requireStaffFresh,type StaffIdentity} from './staff-policy';
import {decryptAPIKey,encryptAPIKey,integrationURL,outboundURL} from './integration-security';
import {readSignalManagement} from './signal-management';
import {revokeExternalGrants} from './external-access';
const types=['api','oidc','saml','gateway'];
const uuid=/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
async function audit(actor:StaffIdentity,action:string,product:string,details:unknown=null){await query('INSERT INTO audit_logs(action,user_id,product_id,target,after_value) VALUES($1,$2,$3,$3,$4)',[action,actor.user_id,product,JSON.stringify(details)]);}
export async function listProducts(actor:StaffIdentity){
 const scope=staffScope(actor);
 await query(`WITH expired AS (UPDATE sync_jobs SET result='error',finished_at=now(),error_message='応答がありません。もう一度試してください' WHERE result='running' AND started_at<now()-interval '30 seconds' RETURNING product_id) UPDATE products SET status=CASE WHEN connection_verified_at IS NULL AND EXISTS(SELECT 1 FROM product_connections c WHERE c.product_id=products.id) THEN 'suspended' ELSE 'error' END,last_sync_result='応答がありません。もう一度試してください' WHERE id IN(SELECT product_id FROM expired)`);
 return (await query(`SELECT p.id,p.slug,p.name,p.logo_url,p.connection_type,p.status,p.connection_verified_at,p.last_synced_at,p.last_sync_result,
 (SELECT count(*)::int FROM subscriptions s WHERE s.product_id=p.id AND s.status IN ('trial','active')) AS company_count,
 (SELECT started_at FROM sync_jobs j WHERE j.product_id=p.id AND j.result='running') AS sync_started_at
 FROM products p WHERE ($1::text[] IS NULL OR p.id=ANY($1)) ORDER BY p.name`,[scope])).rows;
}
export async function productDetail(actor:StaffIdentity,id:string){
 authorizeStaff(actor,'read',id);const product=(await listProducts(actor)).find(p=>p.id===id);assert(product,'プロダクトが見つかりません',404);
 return {product,companies:(await query(`SELECT o.id,o.name,s.id AS contract_id,s.status FROM subscriptions s JOIN organizations o ON o.id=s.organization_id WHERE s.product_id=$1 AND s.status<>'ended' ORDER BY o.name`,[id])).rows,jobs:(await query('SELECT id,started_at,finished_at,result,error_message FROM sync_jobs WHERE product_id=$1 ORDER BY started_at DESC LIMIT 50',[id])).rows};
}
export async function createIntegration(actor:StaffIdentity,input:Record<string,any>){
 authorizeStaff(actor,'staff');requireStaffFresh(actor);
 assert(typeof input.slug==='string'&&/^[a-z][a-z0-9-]{1,62}$/.test(input.slug),'識別名は英小文字と数字・ハイフンで指定してください');
 assert(typeof input.name==='string'&&input.name.trim().length>0&&input.name.length<=100&&types.includes(input.connectionType),'名前と接続方式を確認してください');
 const id=input.slug,config:Record<string,unknown>={};let apiKey:string|null=null;
 if(input.connectionType==='api'){config.apiUrl=integrationURL(input.apiUrl).href;apiKey=encryptAPIKey(String(input.apiKey||''));}
 if(input.connectionType==='saml'){config.acsUrl=integrationURL(input.acsUrl).href;assert(typeof input.entityId==='string'&&input.entityId.length>0&&input.entityId.length<=2048,'Entity IDを確認してください');config.entityId=input.entityId;}
 if(input.connectionType==='gateway'){
  const entry=integrationURL(input.entryUrl);assert(entry.pathname==='/'&&!entry.search&&!entry.port,'入口はドメインだけを指定してください');config.entryUrl=entry.origin;config.targetUrl=integrationURL(input.targetUrl).href;
  config.directAccessBlocked=input.directAccessBlocked===true;config.emergencyAgreed=input.emergencyAgreed===true;
 }
 const redirect=input.connectionType==='gateway'?`${config.entryUrl}/oauth2/callback`:input.redirectUri;
 const clientId=`kg-${secret().slice(0,24)}`,clientSecret=secret();
 const scopes=typeof input.scopes==='string'?input.scopes:'openid profile email';assert(scopes.split(' ').every((s:string)=>['openid','profile','email','offline_access'].includes(s))&&scopes.split(' ').includes('openid'),'スコープを確認してください');
 if(input.connectionType==='oidc'||input.connectionType==='gateway')integrationURL(redirect);
 const logout=input.backchannelLogoutUri?integrationURL(input.backchannelLogoutUri).href:null;
 await transaction(async db=>{
  await db.query(`INSERT INTO products(id,slug,name,client_id,redirect_uris,connection_type,status) VALUES($1,$1,$2,$3,$4,$5,'suspended')`,[id,input.name.trim(),clientId,JSON.stringify(redirect?[redirect]:[]),input.connectionType]);
  await db.query('INSERT INTO product_connections(product_id,config,api_key_encrypted) VALUES($1,$2,$3)',[id,JSON.stringify(config),apiKey]);
  if(input.connectionType==='oidc'||input.connectionType==='gateway')await db.query('INSERT INTO oidc_clients(product_id,client_id,client_secret_hash,redirect_uris,scopes,backchannel_logout_uri) VALUES($1,$2,$3,$4,$5,$6)',[id,clientId,hash(clientSecret),JSON.stringify([redirect]),scopes,logout]);
  await db.query("INSERT INTO entitlement_definitions(product_id,key,label,unit) VALUES($1,'seats','利用者数','人')",[id]);
 });
 await audit(actor,'staff.integration_created',id);
 return {productId:id,...(['oidc','gateway'].includes(input.connectionType)?{clientId,clientSecret}:{}),status:'suspended'};
}
export async function rotateIntegrationSecret(actor:StaffIdentity,id:string){
 authorizeStaff(actor,'staff');requireStaffFresh(actor);const value=secret();
 assert((await query('UPDATE oidc_clients SET client_secret_hash=$2,revision=revision+1 WHERE product_id=$1 RETURNING client_id',[id,hash(value)])).rowCount,'接続先が見つかりません',404);
 await audit(actor,'staff.integration_secret_rotated',id);return {clientSecret:value};
}
export async function syncProduct(actor:StaffIdentity,id:string,fetcher:typeof fetch=fetch){
 authorizeStaff(actor,'companies',id);
 const product=(await query('SELECT p.*,c.config,c.api_key_encrypted FROM products p LEFT JOIN product_connections c ON c.product_id=p.id WHERE p.id=$1',[id])).rows[0];assert(product,'プロダクトが見つかりません',404);
 if(product.connection_verified_at===null&&product.status==='suspended'){authorizeStaff(actor,'staff');requireStaffFresh(actor);}
 const job=await transaction(async db=>{
  await db.query('SELECT id FROM products WHERE id=$1 FOR UPDATE',[id]);
  await db.query("UPDATE sync_jobs SET result='error',finished_at=now(),error_message='応答がありません。もう一度試してください' WHERE product_id=$1 AND result='running' AND started_at<now()-interval '30 seconds'",[id]);
  assert(!(await db.query("SELECT 1 FROM sync_jobs WHERE product_id=$1 AND result='running'",[id])).rowCount,'同期中です',409);
  const row=(await db.query('INSERT INTO sync_jobs(product_id,actor_id) VALUES($1,$2) RETURNING id',[id,actor.user_id])).rows[0];
  if(product.status!=='suspended')await db.query("UPDATE products SET status='syncing' WHERE id=$1",[id]);return row;
 });
 let error:string|null=null;
 try{
  if(product.connection_type==='saml')throw Error('SAMLは接続先が決まってから追加します');
  if(id==='signal'&&!product.config){
   const ids=(await query("SELECT DISTINCT organization_id FROM subscriptions WHERE product_id='signal' AND status<>'ended'")).rows.map(o=>o.organization_id);
   const result=await readSignalManagement(actor.user_id,ids);if(result.status!=='ready')throw Error(`Signalの取得に失敗しました（${result.status}）`);
  }else{
   const config=product.config||{};
   if(product.connection_type==='gateway')assert(config.directAccessBlocked&&config.emergencyAgreed,'直接アクセスの遮断と緊急時の合意を確認してください');
   const client=(await query('SELECT redirect_uris FROM oidc_clients WHERE product_id=$1',[id])).rows[0];
   const target=config.apiUrl||(product.connection_type==='gateway'?new URL('/_gateway_health',config.entryUrl).href:null)||client?.redirect_uris?.[0];
   assert(target,'このプロダクトの接続先を連携設定に登録してください');
   const response=await fetcher(outboundURL(target),{method:'HEAD',redirect:'error',signal:AbortSignal.timeout(8000),headers:product.api_key_encrypted?{Authorization:`Bearer ${decryptAPIKey(product.api_key_encrypted)}`}:{}});
   if(!response.ok)throw Error(`接続先が応答しません（HTTP ${response.status}）`);
  }
 }catch(e){error=e instanceof HttpError?e.message:e instanceof Error&&/^(SAML|Signal|接続先)/.test(e.message)?e.message:'接続を確認できません。URL・許可ホスト・通信設定を確認してください';}
 await transaction(async db=>{
  const done=await db.query("UPDATE sync_jobs SET result=$2,finished_at=now(),error_message=$3 WHERE id=$1 AND result='running' RETURNING id",[job.id,error?'error':'success',error]);
  if(done.rowCount)await db.query(`UPDATE products SET status=CASE WHEN $2::text IS NULL THEN 'active' WHEN connection_verified_at IS NULL AND EXISTS(SELECT 1 FROM product_connections c WHERE c.product_id=products.id) THEN 'suspended' ELSE 'error' END,last_synced_at=now(),last_sync_result=$2,connection_verified_at=CASE WHEN $2::text IS NULL THEN now() ELSE connection_verified_at END WHERE id=$1`,[id,error]);
 });
 await audit(actor,'staff.product_synced',id,{jobId:job.id,result:error?'error':'success'});return {jobId:job.id,result:error?'error':'success',error};
}
export async function contractMembers(actor:StaffIdentity,contractId:string,input?:Record<string,any>){
 assert(uuid.test(contractId),'契約IDを確認してください');
 return transaction(async db=>{
  const contract=(await db.query('SELECT * FROM subscriptions WHERE id=$1 FOR UPDATE',[contractId])).rows[0];assert(contract,'契約が見つかりません',404);authorizeStaff(actor,input?'contracts':'read',contract.product_id);
  if(input){
   requireStaffFresh(actor);assert(uuid.test(input.userId)&&['add','remove'].includes(input.action),'利用者を確認してください');
   const membership=(await db.query("SELECT m.id,m.status,u.status AS user_status FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.organization_id=$1 AND m.user_id=$2",[contract.organization_id,input.userId])).rows[0];assert(membership,'この会社に有効な所属がありません',403);
   if(input.action==='add'){
    assert(membership.status==='active'&&membership.user_status==='active','有効な所属がありません',403);
    assert(contract.status!=='ended','解約済みの契約です',409);assert(['owner','editor','approver','viewer'].includes(input.role),'役割を確認してください');
    const limit=(await db.query('SELECT "limit" FROM entitlements WHERE subscription_id=$1 AND key=\'seats\'',[contractId])).rows[0]?.limit;
    const count=Number((await db.query('SELECT count(*) FROM contract_members WHERE contract_id=$1 AND user_id<>$2',[contractId,input.userId])).rows[0].count);assert(limit==null||count<Number(limit),'利用者数の上限です',409);
    const previous=(await db.query('SELECT role FROM contract_members WHERE contract_id=$1 AND user_id=$2',[contractId,input.userId])).rows[0];if(previous&&previous.role!==input.role)await revokeExternalGrants(db as any,contractId,input.userId);
    await db.query('INSERT INTO contract_members(contract_id,user_id,role) VALUES($1,$2,$3) ON CONFLICT(contract_id,user_id) DO UPDATE SET role=$3',[contractId,input.userId,input.role]);
    await db.query('INSERT INTO product_roles(membership_id,product,role) VALUES($1,$2,$3) ON CONFLICT(membership_id,product) DO UPDATE SET role=$3',[membership.id,contract.product_id,input.role]);
   }else{
    await db.query('DELETE FROM contract_members WHERE contract_id=$1 AND user_id=$2',[contractId,input.userId]);
    await db.query('DELETE FROM product_roles WHERE membership_id=$1 AND product=$2',[membership.id,contract.product_id]);
    await revokeExternalGrants(db as any,contractId,input.userId);
   }
   await db.query("INSERT INTO audit_logs(action,user_id,organization_id,product_id,target,after_value) VALUES('staff.contract_member_changed',$1,$2,$3,$4,$5)",[actor.user_id,contract.organization_id,contract.product_id,input.userId,JSON.stringify({action:input.action,contractId})]);
  }
  return (await db.query('SELECT cm.user_id,cm.role,u.name,u.email FROM contract_members cm JOIN users u ON u.id=cm.user_id WHERE cm.contract_id=$1 ORDER BY u.name',[contractId])).rows;
 });
}
export async function liveProductUsage(actor:StaffIdentity,id:string,organizationId:string,fetcher:typeof fetch=fetch){
 authorizeStaff(actor,'read',id);assert(uuid.test(organizationId),'会社IDを確認してください');
 assert((await query("SELECT 1 FROM subscriptions WHERE organization_id=$1 AND product_id=$2",[organizationId,id])).rowCount,'契約が見つかりません',404);
 if(id==='signal'){
  const result=await readSignalManagement(actor.user_id,[organizationId],true);
  if(result.status!=='ready')return {values:null,asOf:null,error:`使用数を取得できません（${result.status}）`};
  const item=result.items[0];if(!item)return {values:null,asOf:null,error:'使用数の応答がありません'};
  const accounts=item.workspaces.flatMap(w=>w.snsAccounts);
  return {values:{sns_accounts:item.usage.snsAccounts,instagram_accounts:accounts.filter(a=>a.platform==='instagram').length,facebook_accounts:accounts.filter(a=>a.platform==='facebook').length,tiktok_accounts:accounts.filter(a=>a.platform==='tiktok').length},asOf:result.asOf};
 }
 const connection=(await query('SELECT config,api_key_encrypted FROM product_connections WHERE product_id=$1',[id])).rows[0];
 if(!connection?.config?.apiUrl)return {values:null,asOf:null,error:'使用数の取得APIが未設定です'};
 try{
  const url=outboundURL(connection.config.apiUrl);url.searchParams.set('organization_id',organizationId);
  const response=await fetcher(url,{headers:{Authorization:`Bearer ${decryptAPIKey(connection.api_key_encrypted)}`},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
  assert(response.ok&&Number(response.headers.get('content-length')||0)<100000,'使用数を取得できません');
  const reader=response.body?.getReader();assert(reader,'使用数の応答がありません');let size=0;const chunks:Uint8Array[]=[];try{while(true){const r=await reader.read();if(r.done)break;size+=r.value.length;assert(size<100000,'使用数の応答が大きすぎます');chunks.push(r.value);}}finally{await reader.cancel();}
  const payload=JSON.parse(Buffer.concat(chunks).toString());assert(payload.organization_id===organizationId&&payload.product_id===id&&payload.values&&typeof payload.values==='object'&&!Array.isArray(payload.values),'使用数の応答が不正です');
  const keys=(await query('SELECT key FROM entitlement_definitions WHERE product_id=$1',[id])).rows.map(d=>d.key);
  const values=Object.fromEntries(Object.entries(payload.values).filter(([key,value])=>keys.includes(key)&&Number.isSafeInteger(value)&&Number(value)>=0));return {values,asOf:new Date().toISOString()};
 }catch{return {values:null,asOf:null,error:'接続先から使用数を取得できません。もう一度試してください'};}
}
