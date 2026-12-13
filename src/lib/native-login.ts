// Shared server-side transport. OIDC code/PKCE/nonce validation remains in each tool's existing callback.
import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
export type NativeFlow={version:1;issuer:string;callback:string;clientId:string;state:string;requestId:string;cookies:Record<string,string>;expiresAt:string;resume?:string};
export type NativeSettings={issuer:string;callback:string;clientId:string;origin:string};
const fail=()=>new Error('本人確認を続けられません。QRを表示し直してください。');
function local(url:URL){return process.env.NODE_ENV!=='production'&&url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname);}
function issuerURL(value:string){const url=new URL(value);if((url.protocol!=='https:'&&!local(url))||url.origin!==value||url.username||url.password)throw fail();return url;}
function providerURL(value:string|URL,issuer:string){const url=new URL(value,issuer);if(url.origin!==issuer||url.username||url.password||url.hash||!(/^\/(oidc\/|interaction\/|api\/login\/)/.test(url.pathname)||url.pathname==='/authorize'))throw fail();return url;}
async function boundedJSON(response:Response){
 if(!response.ok)throw fail();const reader=response.body?.getReader();if(!reader)throw fail();const chunks:Uint8Array[]=[];let size=0;
 try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>128000)throw fail();chunks.push(part.value);}}finally{await reader.cancel();}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
async function remote(flow:Pick<NativeFlow,'issuer'|'cookies'>,value:string|URL,body:unknown|undefined,fetcher:typeof fetch){
 const url=providerURL(value,flow.issuer);
 const response=await fetcher(url,{method:body===undefined?'GET':'POST',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(10000),headers:{Accept:'application/json',Origin:flow.issuer,Cookie:Object.entries(flow.cookies).map(([key,val])=>`${key}=${val}`).join(';'),...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
 for(const cookie of response.headers.getSetCookie()){
  const pair=cookie.split(';')[0],index=pair.indexOf('=');if(index<1)continue;const name=pair.slice(0,index),val=pair.slice(index+1);
  if(!/^[\w.-]{1,100}$/.test(name)||val.length>2048||/[\r\n;]/.test(val))throw fail();
  if(!val||/max-age=0(?:;|$)/i.test(cookie))delete flow.cookies[name];else flow.cookies[name]=val;
 }
 if(Object.keys(flow.cookies).length>20)throw fail();return response;
}
export function validateNativeFlow(flow:NativeFlow,settings:NativeSettings,id:string){
 issuerURL(settings.issuer);
 if(!flow||flow.version!==1||flow.issuer!==settings.issuer||flow.callback!==settings.callback||flow.clientId!==settings.clientId||flow.requestId!==id||typeof flow.state!=='string'||!flow.state||!flow.cookies||typeof flow.cookies!=='object'||!Number.isFinite(Date.parse(flow.expiresAt))||Date.now()>Date.parse(flow.expiresAt)+30000||Date.parse(flow.expiresAt)>Date.now()+120000)throw fail();
 for(const [name,value] of Object.entries(flow.cookies))if(!/^[\w.-]{1,100}$/.test(name)||typeof value!=='string'||/[\r\n;]/.test(value))throw fail();
}
export async function beginNativeLogin(authorization:string|URL,settings:NativeSettings,fetcher:typeof fetch=fetch){
 issuerURL(settings.issuer);const url=providerURL(authorization,settings.issuer),params=url.searchParams;
 if(!['/oidc/auth','/authorize'].includes(url.pathname)||params.get('redirect_uri')!==settings.callback||params.get('client_id')!==settings.clientId||params.get('code_challenge_method')!=='S256'||!params.get('code_challenge')||!params.get('state')||!params.get('nonce')||params.get('response_type')&&params.get('response_type')!=='code')throw fail();
 const flow:NativeFlow={version:1,issuer:settings.issuer,callback:settings.callback,clientId:settings.clientId,state:params.get('state')!,requestId:'',cookies:{},expiresAt:''};
 let next=url;
 for(let i=0;i<6;i++){
  const response=await remote(flow,next,undefined,fetcher),location=response.headers.get('location');if(![302,303].includes(response.status)||!location)throw fail();
  const target=new URL(location,settings.issuer);
  if(target.origin===settings.issuer&&target.pathname==='/login'){
   if(!flow.cookies.kg_interaction)throw fail();
   const qr=await boundedJSON(await remote(flow,'/api/login/create',{},fetcher));
   if(typeof qr.id!=='string'||!Number.isInteger(qr.number)||qr.number<10||qr.number>99||typeof qr.qr!=='string'||!qr.qr.startsWith('data:image/png;base64,')||!Number.isFinite(Date.parse(qr.expiresAt))||Date.parse(qr.expiresAt)<=Date.now()||Date.parse(qr.expiresAt)>Date.now()+120000)throw fail();
   flow.requestId=qr.id;flow.expiresAt=qr.expiresAt;
   return {flow,public:{id:qr.id,qr:qr.qr,number:qr.number,expiresAt:qr.expiresAt}};
  }
  next=providerURL(target,settings.issuer);
 }
 throw fail();
}
export async function pollNativeLogin(flow:NativeFlow,settings:NativeSettings,id:string,fetcher:typeof fetch=fetch):Promise<{status:string;callback?:string;organizations?:{id:string;name:string}[]}>{
 validateNativeFlow(flow,settings,id);
 let next:URL;
 if(flow.resume){next=providerURL(flow.resume,settings.issuer);}else{
 const state=await boundedJSON(await remote(flow,`/api/login/status?id=${encodeURIComponent(id)}`,undefined,fetcher));
 if(['expired','denied','completed'].includes(state.status))return {status:state.status==='completed'?'expired':state.status};
 if(['pending','scanned'].includes(state.status))return {status:Date.now()>Date.parse(flow.expiresAt)?'expired':state.status};
 if(state.status!=='approved')throw fail();
 const redeemed=await boundedJSON(await remote(flow,'/api/login/redeem',{id},fetcher));
 if(typeof redeemed.redirect!=='string')throw fail();next=providerURL(redeemed.redirect,settings.issuer);
 }
 if(!next.pathname.startsWith('/interaction/'))throw fail();
 for(let i=0;i<8;i++){
  const response=await remote(flow,next,undefined,fetcher);
  if(response.status===200){
   const selection=await boundedJSON(response);
   if(selection.status!=='selection_required'||!Array.isArray(selection.organizations)||selection.organizations.length<2||selection.organizations.length>100||selection.organizations.some((o:any)=>typeof o.id!=='string'||typeof o.name!=='string'))throw fail();
   flow.resume=next.href;
   return {status:'selection_required',organizations:selection.organizations.map((o:any)=>({id:o.id,name:o.name}))};
  }
  const location=response.headers.get('location');if(![302,303].includes(response.status)||!location)throw fail();
  const target=new URL(location,settings.issuer),callback=new URL(settings.callback);
  if(target.origin===callback.origin&&target.pathname===callback.pathname){
   if(target.searchParams.getAll('state').length!==1||target.searchParams.get('state')!==flow.state||!target.searchParams.get('code')||target.searchParams.has('error'))throw fail();
   return {status:'complete',callback:target.href};
  }
  next=providerURL(target,settings.issuer);
 }
 throw fail();
}
export type NativeAdapter=NativeSettings&{
 start:()=>Promise<string|URL>;finish:(callback:string)=>Promise<unknown>;
 read:()=>Promise<string|undefined>;write:(value:string,ttl:number)=>Promise<void>;
 markPopup:(state:string)=>Promise<void>;
 protect:(value:string)=>Promise<string>|string;reveal:(value:string)=>Promise<string>|string;
};
export async function nativeAction(request:Request,adapter:NativeAdapter,fetcher:typeof fetch=fetch){
 if(request.method!=='POST'||request.headers.get('origin')!==adapter.origin)return Response.json({error:'送信元を確認してください。'},{status:403,headers:{'Cache-Control':'no-store'}});
 try{
  const reader=request.body?.getReader();if(!reader)throw fail();let size=0;const chunks:Uint8Array[]=[];try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>1024)throw fail();chunks.push(part.value);}}finally{await reader.cancel();}const input=JSON.parse(Buffer.concat(chunks).toString());
  if(input.action==='popup'){
   const url=new URL(await adapter.start());if(url.origin!==adapter.issuer||!url.searchParams.get('state'))throw fail();url.searchParams.set('display','popup');await adapter.markPopup(url.searchParams.get('state')!);
   return Response.json({url:url.href,state:url.searchParams.get('state')},{headers:{'Cache-Control':'no-store'}});
  }
  if(input.action==='qr'){
   const result=await beginNativeLogin(await adapter.start(),adapter,fetcher);
   const value=await adapter.protect('kagimo-native-v1:'+JSON.stringify(result.flow));if(value.length>3800)throw fail();
   await adapter.write(value,Math.min(120,Math.ceil((Date.parse(result.flow.expiresAt)-Date.now())/1000)+30));
   return Response.json(result.public,{headers:{'Cache-Control':'no-store'}});
  }
  if(input.action==='cancel'){await adapter.write('',0);return Response.json({ok:true},{headers:{'Cache-Control':'no-store'}});}
  if(!['poll','select'].includes(input.action)||typeof input.id!=='string')throw fail();
  const stored=await adapter.read();if(!stored)throw fail();const raw=await adapter.reveal(stored);if(!raw.startsWith('kagimo-native-v1:'))throw fail();
  const flow=JSON.parse(raw.slice('kagimo-native-v1:'.length)) as NativeFlow;
  validateNativeFlow(flow,adapter,input.id);
  if(input.action==='select'){
   if(!flow.resume||typeof input.organizationId!=='string'||input.organizationId.length>100)throw fail();
   const selected=await boundedJSON(await remote(flow,'/api/login/company',{organizationId:input.organizationId},fetcher));
   if(typeof selected.redirect!=='string'||providerURL(selected.redirect,adapter.issuer).href!==flow.resume)throw fail();
  }
  const result=await pollNativeLogin(flow,adapter,input.id,fetcher);
  if(result.status==='selection_required'){
   const value=await adapter.protect('kagimo-native-v1:'+JSON.stringify(flow));if(value.length>3800)throw fail();
   await adapter.write(value,Math.max(1,Math.ceil((Date.parse(flow.expiresAt)-Date.now())/1000)+30));
  }
  if(result.status==='complete'){
   await adapter.finish(result.callback!);await adapter.write('',0);
  }
  return Response.json({status:result.status,...(result.organizations?{organizations:result.organizations}:{})},{headers:{'Cache-Control':'no-store'}});
 }catch{return Response.json({error:'本人確認を完了できませんでした。QRを表示し直すか、PCの認証をやり直してください。'},{status:400,headers:{'Cache-Control':'no-store'}});}
}
export function popupResult(origin:string,state:string,ok:boolean,continuePath:string){
 const target=new URL(continuePath,origin);if(target.origin!==origin)throw fail();const nonce=randomBytes(18).toString('base64');
 const payload=JSON.stringify({type:'kagimo:login',state,ok}).replace(/</g,'\\u003c');
 const html=`<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>本人確認</title><p>${ok?'本人確認が完了しました。元の画面に戻ります。':'本人確認を完了できませんでした。元の画面でやり直してください。'}</p><script nonce="${nonce}">if(window.opener){window.opener.postMessage(${payload},${JSON.stringify(origin)});window.close();}</script><p><a href="${target.href.replace(/&/g,'&amp;').replace(/"/g,'&quot;')}">元の画面に戻る</a></p></html>`;
 return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':`default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`}});
}

export function sealNativeCookie(value:string,key:Uint8Array,origin:string){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from('kagimo-native-v1:'+origin));const data=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64url');
}
export function openNativeCookie(value:string,key:Uint8Array,origin:string){
 if(value.length>3800)throw fail();const data=Buffer.from(value,'base64url');const cipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));cipher.setAAD(Buffer.from('kagimo-native-v1:'+origin));cipher.setAuthTag(data.subarray(12,28));return Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]).toString('utf8');
}
