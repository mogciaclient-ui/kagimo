import {createPrivateKey,sign} from 'node:crypto';
import type {SignalOrganization,SignalReadResult,SignalReadStatus,SignalWorkspace} from './signal-management-types';
const base='https://signal-tool.com/api/management';
const uuid=/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const statuses=['draft','pending_approval','rejected','scheduled','publishing','published','failed'];
function object(v:unknown):Record<string,any>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Invalid response');return v;}
function string(v:unknown,max=256){if(typeof v!=='string'||v.length>max)throw Error('Invalid response');return v;}
function number(v:unknown,integer=true){if(typeof v!=='number'||!Number.isFinite(v)||v<0||integer&&!Number.isSafeInteger(v))throw Error('Invalid response');return v;}
function nullableNumber(v:unknown,integer=true){return v===null?null:number(v,integer);}
function bool(v:unknown){if(typeof v!=='boolean')throw Error('Invalid response');return v;}
function time(v:unknown){if(v===null||v===undefined)return null;const s=string(v,40);if(!Number.isFinite(Date.parse(s)))throw Error('Invalid response');return s;}
function month(v:unknown){const s=string(v,7);if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(s))throw Error('Invalid response');return s;}
function array(v:unknown,max=1000):any[]{if(!Array.isArray(v)||v.length>max)throw Error('Invalid response');return v;}
// Pick only documented fields, so unexpected secrets from an upstream regression never reach the browser.
export function signalOrganization(value:unknown):SignalOrganization{
 const o=object(value),id=string(o.organizationId,36);if(!uuid.test(id)||o.contract!==null)throw Error('Invalid response');
 const workspaces:SignalWorkspace[]=array(o.workspaces,100).map(v=>{
  const w=object(v),p=object(w.posts),u=object(w.usage),sns=object(u.snsAccounts),ai=object(u.ai),counts=object(p.byStatus);
  if(sns.unit!=='account'||ai.currency!=='USD')throw Error('Invalid response');
  return {id:string(w.id,128),name:string(w.name),approvalRequired:bool(w.approvalRequired),operators:array(w.operators,100).map(v=>{const a=object(v);if(a.role!=='operator')throw Error('Invalid response');return {name:string(a.name),role:'operator' as const};}),
   snsAccounts:array(w.snsAccounts).map(v=>{const a=object(v);let connectionCheck=null;
    if(a.connectionCheck!==null&&a.connectionCheck!==undefined){const c=object(a.connectionCheck);connectionCheck={status:string(c.status,64),checkedAt:time(c.checkedAt),canPost:c.canPost===null?null:bool(c.canPost),canFetchAnalytics:c.canFetchAnalytics===null?null:bool(c.canFetchAnalytics)};}
    return {platform:string(a.platform,64),username:string(a.username),status:string(a.status,64),lastSyncedAt:time(a.lastSyncedAt),connectionCheck};}),
   posts:{total:number(p.total),byStatus:Object.fromEntries(statuses.map(s=>[s,number(counts[s])])),nextScheduledAt:time(p.nextScheduledAt)},
   usage:{snsAccounts:{used:number(sns.used),unit:'account' as const},ai:{month:month(ai.month),requests:number(ai.requests),spentOrReservedUsd:number(ai.spentOrReservedUsd,false),currency:'USD' as const,workspaceBudgetUsd:nullableNumber(ai.workspaceBudgetUsd,false),workspaceRequestLimit:nullableNumber(ai.workspaceRequestLimit)}}};
 });
 const usage=object(o.usage);if(number(o.workspaceCount)!==workspaces.length||usage.currency!=='USD'||new Set(workspaces.map(w=>w.id)).size!==workspaces.length)throw Error('Invalid response');
 return {organizationId:id,workspaceCount:workspaces.length,workspaces,usage:{snsAccounts:number(usage.snsAccounts),aiRequests:number(usage.aiRequests),aiSpentOrReservedUsd:number(usage.aiSpentOrReservedUsd,false),month:month(usage.month),currency:'USD'},contract:null};
}
export function managementToken(actorSubject:string,organizations:string[],env:NodeJS.ProcessEnv=process.env,now=Math.floor(Date.now()/1000)){
 if(!uuid.test(actorSubject)||!organizations.length||organizations.length>100||organizations.some(id=>!uuid.test(id))||new Set(organizations).size!==organizations.length)throw Error('Invalid identity or scope');
 const kid=env.SIGNAL_MANAGEMENT_KEY_ID;if(!kid||!/^[\w.-]{1,128}$/.test(kid)||!env.SIGNAL_MANAGEMENT_PRIVATE_KEY)throw Error('Management key is not configured');
 const key=createPrivateKey(env.SIGNAL_MANAGEMENT_PRIVATE_KEY.replace(/\\n/g,'\n'));
 if(key.asymmetricKeyType!=='rsa'||(key.asymmetricKeyDetails?.modulusLength||0)<2048)throw Error('Invalid management key');
 const encode=(v:unknown)=>Buffer.from(JSON.stringify(v)).toString('base64url');
 const content=`${encode({alg:'RS256',typ:'JWT',kid})}.${encode({iss:'https://www.kagimo.app',aud:base,sub:'kagimo-signal-management',iat:now,exp:now+60,scope:'signal:management:read',actor_subject:actorSubject,organization_ids:organizations})}`;
 return `${content}.${sign('RSA-SHA256',Buffer.from(content),key).toString('base64url')}`;
}
async function boundedResponse(response:Response){
 if(Number(response.headers.get('content-length')||0)>2_000_000)throw Error('Oversized response');
 const reader=response.body?.getReader();if(!reader)throw Error('Missing response');const chunks:Uint8Array[]=[];let size=0;
 try{while(true){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>2_000_000){await reader.cancel();throw Error('Oversized response');}chunks.push(r.value);}}finally{reader.releaseLock();}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export async function readSignalManagement(actorSubject:string,organizations:string[],detail=false,env:NodeJS.ProcessEnv=process.env,fetcher:typeof fetch=fetch):Promise<SignalReadResult>{
 const requestIds:string[]=[];const result=(status:SignalReadStatus,items:SignalOrganization[]=[],asOf:string|null=null):SignalReadResult=>({status,items,asOf,requestIds});
 if(env.SIGNAL_MANAGEMENT_ENABLED!=='1')return result('disabled');
 if(!organizations.length)return result('ready',[],new Date().toISOString());
 if(organizations.length>200||detail&&organizations.length!==1)return result('invalid_response');
 const items:SignalOrganization[]=[];let asOf:string|null=null;
 try{
  for(let start=0;start<organizations.length;start+=100){
   const ids=organizations.slice(start,start+100);let token:string;try{token=managementToken(actorSubject,ids,env);}catch{return result('disabled');}
   let after:string|undefined;const seen=new Set<string>();
   for(let page=0;page<3;page++){
    const endpoint=detail?`${base}/organizations/${encodeURIComponent(ids[0])}`:`${base}/organizations?${new URLSearchParams({limit:'50',...(after?{after}:{})})}`;
    const response=await fetcher(endpoint,{method:'GET',headers:{Authorization:`Bearer ${token}`},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});
    const requestId=response.headers.get('x-request-id');if(requestId&&/^[\w-]{1,128}$/.test(requestId))requestIds.push(requestId);
    if(!response.ok)return result(response.status===401?'authentication_failed':response.status===403?'forbidden':response.status===404?'not_ready':'unavailable');
    let payload:Record<string,any>;try{payload=object(await boundedResponse(response));}catch{return result('invalid_response');}
    const at=time(payload.asOf);if(!at)return result('invalid_response');if(!asOf||at<asOf)asOf=at;
    const batch=(detail?[payload]:array(payload.items,50)).map(signalOrganization);
    if(batch.some(o=>!ids.includes(o.organizationId)||items.some(old=>old.organizationId===o.organizationId))||new Set(batch.map(o=>o.organizationId)).size!==batch.length)return result('invalid_response');
    items.push(...batch);
    if(detail||payload.nextCursor===null)break;
    const next=string(payload.nextCursor,36);if(!uuid.test(next)||!ids.includes(next)||seen.has(next)||page===2)return result('invalid_response');
    seen.add(next);after=next;
   }
  }
  return result('ready',items,asOf);
 }catch{return result('unavailable');}
}
