import {randomUUID} from 'node:crypto';
import {query,transaction} from './db';
import {assert,HttpError} from './core';
import {authorizeStaff,requireStaffFresh,type StaffIdentity} from './staff-policy';
import {workspaceManagementToken} from './signal-identity-client';

const endpoint='https://signal-tool.com/api/management/workspace-links';
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(v);
export type SignalWorkspaceOption={id:string;name:string};
export type WorkspaceList={organizationId:string;current:SignalWorkspaceOption|null;items:SignalWorkspaceOption[];nextCursor:string|null};
export type WorkspaceWrite={action:'link'|'create';organizationId:string;operationId:string;reason:string;workspaceId?:string;name?:string};
type WorkspaceRequest=WorkspaceWrite|{action:'list';organizationId:string;search:string;after?:string};
export type WorkspaceResult={organizationId:string;operationId:string;workspace:SignalWorkspaceOption};
function object(v:unknown):Record<string,unknown>{assert(v&&typeof v==='object'&&!Array.isArray(v),'Signalの確認結果が不正です',503);return v as Record<string,unknown>;}
function option(v:unknown):SignalWorkspaceOption{const w=object(v);assert(uuid(w.id)&&typeof w.name==='string'&&w.name.trim().length>0&&w.name.length<=200,'Signalの作業場所を確認できません',503);return {id:w.id,name:w.name};}
export async function requestSignalWorkspaces(actor:StaffIdentity,request:WorkspaceRequest,env:NodeJS.ProcessEnv=process.env,fetcher:typeof fetch=fetch):Promise<WorkspaceList|WorkspaceResult>{
 authorizeStaff(actor,'staff');requireStaffFresh(actor);
 assert(env.SIGNAL_WORKSPACE_MANAGEMENT_ENABLED==='1','Signalの作業場所の接続設定は準備中です',503);
 const body=JSON.stringify(request);let response:Response;
 try{response=await fetcher(endpoint,{method:'POST',headers:{Authorization:'Bearer '+workspaceManagementToken(actor.user_id,actor.auth_at,body,env),'Content-Type':'application/json'},body,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});}catch(error){if(error instanceof HttpError)throw error;throw new HttpError(503,'Signalに接続できませんでした。接続状況を確認してから再試行してください');}
 if(!response.ok){
  if(response.status===409)throw new HttpError(409,'会社または作業場所は既に接続されています。接続状況を再読み込みしてください');
  if(response.status===400)throw new HttpError(400,'会社名・作業場所・検索条件を確認してください');
  throw new HttpError(503,'Signalの接続設定と実行権限を確認してください');
 }
 assert(Number(response.headers.get('content-length')||0)<=65536,'Signalの確認結果が大きすぎます',503);
 const reader=response.body?.getReader();assert(reader,'Signalの確認結果がありません',503);const chunks:Uint8Array[]=[];let size=0;
 try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>65536){await reader.cancel();throw new HttpError(503,'Signalの確認結果が大きすぎます');}chunks.push(part.value);}}finally{reader.releaseLock();}
 let value:Record<string,unknown>;try{value=object(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{throw new HttpError(503,'Signalの確認結果が不正です');}
 assert(value.organizationId===request.organizationId,'Signalの会社が一致しません',503);
 if(request.action==='list'){
  assert(Array.isArray(value.items)&&value.items.length<=50&&(value.nextCursor===null||uuid(value.nextCursor)),'Signalの一覧を確認できません',503);
  assert(!request.after||value.nextCursor!==request.after,'Signalのページ情報が更新されていません',503);
  const items=value.items.map(option);assert(new Set(items.map(w=>w.id)).size===items.length,'Signalの一覧が重複しています',503);
  return {organizationId:request.organizationId,current:value.current===null?null:option(value.current),items,nextCursor:value.nextCursor};
 }
 assert(value.operationId===request.operationId,'Signalの操作結果が一致しません',503);
 const workspace=option(value.workspace);
 assert(request.action!=='link'||workspace.id===request.workspaceId,'Signalの作業場所が一致しません',503);
 assert(request.action!=='create'||workspace.name===request.name,'Signalの作業場所名が一致しません',503);
 return {organizationId:request.organizationId,operationId:request.operationId,workspace};
}
async function company(actor:StaffIdentity,organizationId:unknown){
 authorizeStaff(actor,'staff');requireStaffFresh(actor);assert(uuid(organizationId),'会社を確認してください');
 const org=(await query("SELECT id,name FROM organizations WHERE id=$1 AND status='active'",[organizationId])).rows[0];assert(org,'有効な会社が見つかりません',404);return org;
}
export async function listSignalWorkspaces(actor:StaffIdentity,organizationId:string,search='',after?:string,send=requestSignalWorkspaces){
 await company(actor,organizationId);assert(typeof search==='string'&&search.length<=200&&(!after||uuid(after)),'検索条件を確認してください');
 return await send(actor,{action:'list',organizationId,search:search.trim(),...(after?{after}:{})}) as WorkspaceList;
}
export async function connectSignalWorkspace(actor:StaffIdentity,input:Record<string,unknown>,send=requestSignalWorkspaces){
 const org=await company(actor,input.organizationId);
 assert(input.action==='link'||input.action==='create','接続方法を確認してください');
 assert(input.confirmed===true,'会社と作業場所の内容を確認してください');
 const reason=typeof input.reason==='string'?input.reason.trim():'';assert(reason.length>0&&reason.length<=500,'接続理由を入力してください');
 const name=typeof input.name==='string'?input.name.trim():'';
 assert(input.action!=='create'||name.length>0&&name.length<=200,'作業場所名を入力してください');
 assert(input.action!=='link'||uuid(input.workspaceId),'作業場所を選択してください');
 const intent={action:input.action,organizationId:org.id,reason,...(input.action==='link'?{workspaceId:input.workspaceId}:{name})};
 let failure:unknown,result:WorkspaceResult|undefined;
 await transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,487004))',[org.id]);
  assert((await db.query("SELECT 1 FROM organizations WHERE id=$1 AND status='active' FOR SHARE",[org.id])).rowCount,'停止中の会社には接続できません',409);
  // Append-only journal: an ambiguous upstream failure can be retried with the exact operation.
  const previous=(await db.query("SELECT target,user_id,after_value FROM audit_logs WHERE organization_id=$1 AND action IN ('staff.signal_workspace_failed','staff.signal_workspace_connected') ORDER BY id DESC LIMIT 1",[org.id])).rows[0];
  const retry=previous?.after_value?.intent;
  const same=retry&&previous.user_id===actor.user_id&&Object.keys(retry).length===Object.keys(intent).length&&Object.entries(intent).every(([key,value])=>retry[key]===value)&&previous.after_value.status==='failed';
  const operationId=same?previous.target:randomUUID();
  const request={...intent,operationId} as WorkspaceWrite;
  try{
   const remote=await send(actor,request) as WorkspaceResult;
   assert(remote.organizationId===org.id&&remote.operationId===operationId,'Signalの操作結果が一致しません',503);
   result=remote;
  }catch(error){failure=error;}
  await db.query('INSERT INTO audit_logs(action,user_id,organization_id,target,product_id,after_value) VALUES($1,$2,$3,$4,\'signal\',$5)',[failure?'staff.signal_workspace_failed':'staff.signal_workspace_connected',actor.user_id,org.id,operationId,JSON.stringify({intent,status:failure?'failed':'ready',...(result?{workspace:result.workspace}:{})})]);
 });
 if(failure)throw failure;return result!;
}
