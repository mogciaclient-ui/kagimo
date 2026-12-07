import {createHash,createPrivateKey,sign} from 'node:crypto';
import {HttpError} from './core';
export type IdentityChange={operationId:string;organizationId:string;subject:string;name:string;email:string;enabled:boolean;signalSubject?:string};
const endpoint='https://signal-tool.com/api/management/identities';
function managementToken(actor:string,authAt:Date|string,body:string,audience:string,scope:string,env:NodeJS.ProcessEnv,now:number){
 const authTime=Math.floor(new Date(authAt).getTime()/1000);
 if(!Number.isSafeInteger(authTime)||authTime>now+5||now-authTime>600)throw new HttpError(403,'もう一度本人確認してください');
 if(!env.SIGNAL_IDENTITY_PRIVATE_KEY||!env.SIGNAL_IDENTITY_KEY_ID)throw new HttpError(503,'Signalの管理API設定が未完了です');
 const key=createPrivateKey(env.SIGNAL_IDENTITY_PRIVATE_KEY.replace(/\\n/g,'\n'));
 if(key.asymmetricKeyType!=='rsa'||(key.asymmetricKeyDetails?.modulusLength||0)<2048)throw new HttpError(503,'Signalの管理API設定を確認してください');
 const enc=(v:unknown)=>Buffer.from(JSON.stringify(v)).toString('base64url');
 const content=enc({alg:'RS256',typ:'JWT',kid:env.SIGNAL_IDENTITY_KEY_ID})+'.'+enc({iss:'https://www.kagimo.app',aud:audience,sub:'kagimo-identity-admin',scope,actor_subject:actor,actor_role:'owner',auth_time:authTime,iat:now,exp:now+60,body_sha256:createHash('sha256').update(body).digest('hex')});
 return content+'.'+sign('RSA-SHA256',Buffer.from(content),key).toString('base64url');
}
export function identityToken(actor:string,authAt:Date|string,body:string,env:NodeJS.ProcessEnv=process.env,now=Math.floor(Date.now()/1000)){
 return managementToken(actor,authAt,body,endpoint,'signal:identity:write',env,now);
}
const customerEndpoint='https://signal-tool.com/api/management/customer-identities';
export type CustomerIdentityChange=IdentityChange&{role:'owner'|'editor'|'approver'|'viewer'};
export function customerIdentityToken(actor:string,authAt:Date|string,body:string,env:NodeJS.ProcessEnv=process.env,now=Math.floor(Date.now()/1000)){
 return managementToken(actor,authAt,body,customerEndpoint,'signal:customer-identity:write',env,now);
}
export function workspaceManagementToken(actor:string,authAt:Date|string,body:string,env:NodeJS.ProcessEnv=process.env,now=Math.floor(Date.now()/1000)){
 return managementToken(actor,authAt,body,'https://signal-tool.com/api/management/workspace-links','signal:workspace:manage',env,now);
}
export async function syncSignalCustomer(actor:string,authAt:Date|string,change:CustomerIdentityChange,fetcher:typeof fetch=fetch){
 if(process.env.SIGNAL_CUSTOMER_IDENTITY_ENABLED!=='1')throw new HttpError(503,'Signalのお客さまアカウント発行は接続準備中です');
 const value=await sendIdentity(customerEndpoint,customerIdentityToken,actor,authAt,change,fetcher);
 if(value.organizationId!==change.organizationId||value.role!==change.role)throw new HttpError(503,'Signalの会社・権限の確認結果が一致しません');
 return {subject:value.subject,signalSubject:value.signalSubject,enabled:value.enabled};
}
export async function syncSignalIdentity(actor:string,authAt:Date|string,change:IdentityChange,fetcher:typeof fetch=fetch){
 const value=await sendIdentity(endpoint,identityToken,actor,authAt,change,fetcher);
 return {subject:value.subject,signalSubject:value.signalSubject,enabled:value.enabled};
}
async function sendIdentity(url:string,token:typeof identityToken,actor:string,authAt:Date|string,change:IdentityChange,fetcher:typeof fetch){
 const body=JSON.stringify(change);let response:Response;
 try{response=await fetcher(url,{method:'POST',headers:{Authorization:`Bearer ${token(actor,authAt,body)}`,'Content-Type':'application/json'},body,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});}catch(error){if(error instanceof HttpError)throw error;throw new HttpError(503,'Signalとの通信を確認できません 同じ設定で再試行できます');}
 if(!response.ok){
  if(response.status===400)throw new HttpError(400,'Signal IDと会社の指定を確認してください');
  if(response.status===409)throw new HttpError(409,'Signalの対応付けが競合しています 既存IDを確認してください');
  throw new HttpError(503,'Signal側の権限と管理API設定を確認してください');
 }
 const reader=response.body?.getReader();if(!reader)throw new HttpError(503,'Signalからの確認結果がありません');
 const chunks:Uint8Array[]=[];let length=0;
 try{while(true){const part=await reader.read();if(part.done)break;length+=part.value.length;if(length>8192){await reader.cancel();throw new HttpError(503,'Signalからの確認結果を確認してください');}chunks.push(part.value);}}finally{reader.releaseLock();}
 const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 if(value.subject!==change.subject||typeof value.signalSubject!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(value.signalSubject)||value.enabled!==change.enabled)throw new HttpError(503,'Signalからの確認結果が一致しません');
 return {subject:value.subject as string,signalSubject:value.signalSubject as string,enabled:value.enabled as boolean,organizationId:value.organizationId as string|undefined,role:value.role as string|undefined};
}
