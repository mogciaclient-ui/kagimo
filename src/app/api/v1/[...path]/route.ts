import {socialLimits} from '@/lib/social-account-limits';
import {boundedJson,boundedText} from '@/lib/request-body';
import {NextRequest,NextResponse} from 'next/server';
import {timingSafeEqual} from 'node:crypto';
import {query,transaction} from '@/lib/db';
import {assert,hash,secret,HttpError} from '@/lib/core';
import {rateLimit,ip} from '@/lib/security';
import {publicationEpoch} from '@/lib/contract-publication';
export const dynamic='force-dynamic';
const json=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'no-store'}});
async function handle(req:NextRequest){
 const path=req.nextUrl.pathname.slice('/api/v1/'.length).split('/');
 if(path[0]==='token'&&req.method==='POST'){
  await rateLimit(`product-token:${ip(req)}`,30,60);
  const auth=req.headers.get('authorization')||'';assert(auth.startsWith('Basic '),'クライアント認証が必要です',401);
  const decoded=Buffer.from(auth.slice(6),'base64').toString(),colon=decoded.indexOf(':');assert(colon>0,'クライアント認証が必要です',401);
  const client=(await query("SELECT * FROM product_api_clients WHERE client_id=$1 AND status='active'",[decoded.slice(0,colon)])).rows[0];
  const actual=hash(decoded.slice(colon+1));assert(client&&timingSafeEqual(Buffer.from(client.secret_hash),Buffer.from(actual)),'クライアント認証に失敗しました',401);
  const form=new URLSearchParams(await boundedText(req));assert(form.get('grant_type')==='client_credentials','grant_typeを確認してください');
  const token=secret();await query('INSERT INTO product_api_tokens(token_hash,client_id) VALUES($1,$2)',[hash(token),client.client_id]);return json({access_token:token,token_type:'Bearer',expires_in:300,scope:client.client_id==='signal-social-limits'?'social-limits:signal':`subscriptions:${client.product_id} usage:${client.product_id}`});
 }
 const auth=req.headers.get('authorization')||'';assert(auth.startsWith('Bearer '),'認証が必要です',401);
 const client=(await query(`SELECT c.product_id,c.client_id FROM product_api_tokens t JOIN product_api_clients c ON c.client_id=t.client_id WHERE t.token_hash=$1 AND t.expires_at>now() AND c.status='active'`,[hash(auth.slice(7))])).rows[0];assert(client,'認証の有効期限が切れています',401);
 await rateLimit(`product-api:${client.client_id}`,600,60);
 if(path[0]==='organizations'&&path[2]==='social-account-limits'&&path.length===3&&req.method==='GET'){
  assert(client.client_id==='signal-social-limits'&&client.product_id==='signal','接続枠を取得する権限がありません',403);
  assert(/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(path[1]),'会社を確認してください');
  return transaction(async db=>{
   await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const org=(await db.query('SELECT id FROM organizations WHERE id=$1',[path[1]])).rows[0];assert(org,'会社が見つかりません',404);
   const subscription=(await db.query("SELECT s.id FROM subscriptions s JOIN organizations o ON o.id=s.organization_id WHERE s.organization_id=$1 AND s.product_id='signal' AND s.status='active' AND o.status='active' AND s.starts_on<=(now() AT TIME ZONE 'Asia/Tokyo')::date AND (s.ends_on IS NULL OR s.ends_on>=(now() AT TIME ZONE 'Asia/Tokyo')::date) ORDER BY s.updated_at DESC LIMIT 1",[org.id])).rows[0];
   const limits=subscription?socialLimits(Object.fromEntries((await db.query('SELECT key,\"limit\" FROM entitlements WHERE subscription_id=$1',[subscription.id])).rows.map(r=>[r.key,r.limit===null?null:Number(r.limit)]))):{sns_accounts:0,instagram_accounts:0,facebook_accounts:0,tiktok_accounts:0};
   return json({organizationId:org.id,limits,active:Boolean(subscription)});
  });
 }
 assert(client.client_id!=='signal-social-limits','接続枠以外の操作はできません',403);
 if(path[0]==='organizations'&&path[2]==='subscriptions'&&path.length===4&&req.method==='GET'){
  if(client.client_id.startsWith('signal-company-'))assert(client.client_id==='signal-company-'+path[1],'この会社の契約だけ参照できます',403);
  assert(path[3]===client.product_id,'他のプロダクトは参照できません',403);
  assert(/^[a-f\d-]{36}$/i.test(path[1]),'会社IDを確認してください');
  assert((await query(`SELECT 1 FROM contract_integrations WHERE product_id=$1 AND enabled UNION SELECT 1 FROM organization_contract_integrations WHERE organization_id=$2 AND product_id=$1 UNION SELECT 1 FROM organizations WHERE id=$2 AND contracts_managed AND $1='signal'`,[client.product_id,path[1]])).rowCount,'契約の切り替えはまだ完了していません',503);
  return transaction(async db=>{
  await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const s=(await db.query(`SELECT s.*,p.name AS plan_name,s.status='active' AND o.status='active' AND s.starts_on<=(now() AT TIME ZONE 'Asia/Tokyo')::date AND (s.ends_on IS NULL OR s.ends_on>=(now() AT TIME ZONE 'Asia/Tokyo')::date) AS can_login FROM subscriptions s JOIN organizations o ON o.id=s.organization_id LEFT JOIN plans p ON p.id=s.plan_id WHERE s.organization_id=$1 AND s.product_id=$2 ORDER BY (s.status<>'ended') DESC,s.updated_at DESC LIMIT 1`,[path[1],client.product_id])).rows[0];assert(s,'契約が見つかりません',404);
  const limits=Object.fromEntries((await db.query('SELECT key,"limit" FROM entitlements WHERE subscription_id=$1',[s.id])).rows.map(row=>[row.key,row.limit===null?null:Number(row.limit)]));
  const epoch=await publicationEpoch(db,s.organization_id,s.product_id);
  return json({organization_id:s.organization_id,product_id:s.product_id,subscription_id:s.id,plan:s.plan_name,status:s.status,can_login:s.can_login,starts_on:s.starts_on,ends_on:s.ends_on,revision:s.revision,publication_epoch:epoch,limits,cache_seconds:0});
  });
 }
 if(path[0]==='usage'&&path.length===1&&req.method==='POST'){
  const body=await boundedJson(req);assert(body&&/^[a-f\d-]{36}$/i.test(body.organization_id)&&body.product_id===client.product_id,'会社とプロダクトを確認してください');
  if(client.client_id.startsWith('signal-company-'))assert(client.client_id==='signal-company-'+body.organization_id,'この会社の使用数だけ報告できます',403);
  assert(typeof body.reported_at==='string'&&Number.isFinite(Date.parse(body.reported_at))&&Date.parse(body.reported_at)<=Date.now()+300000&&Date.parse(body.reported_at)>Date.now()-30*86400000,'報告日時を確認してください');
  assert(body.values&&typeof body.values==='object'&&!Array.isArray(body.values)&&Object.keys(body.values).length>0&&Object.keys(body.values).length<=100,'使用数を確認してください');
  const definitions=(await query('SELECT key FROM entitlement_definitions WHERE product_id=$1',[client.product_id])).rows.map(row=>row.key);
  for(const [key,value] of Object.entries(body.values))assert(definitions.includes(key)&&Number.isSafeInteger(value)&&Number(value)>=0,'使用数は登録済みの項目と0以上の整数で指定してください');
  assert((await query('SELECT 1 FROM subscriptions WHERE organization_id=$1 AND product_id=$2',[body.organization_id,client.product_id])).rowCount,'契約が見つかりません',404);
  await transaction(async db=>{for(const [key,value] of Object.entries(body.values))await db.query(`INSERT INTO usage_snapshots(organization_id,product_id,key,value,reported_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(organization_id,product_id,key) DO UPDATE SET value=EXCLUDED.value,reported_at=EXCLUDED.reported_at,received_at=now() WHERE usage_snapshots.reported_at<EXCLUDED.reported_at`,[body.organization_id,client.product_id,key,value,body.reported_at]);});return json({ok:true});
 }
 throw new HttpError(404,'見つかりません');
}
async function route(req:NextRequest){try{return await handle(req);}catch(e){return json({error:e instanceof HttpError?e.message:'処理を完了できませんでした'},e instanceof HttpError?e.status:500);}}
export const GET=route;export const POST=route;
