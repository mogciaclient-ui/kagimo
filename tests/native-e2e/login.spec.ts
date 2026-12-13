import {test,expect} from '@playwright/test';
import {createServer,type Server} from 'node:http';
import {createHash,randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createRemoteJWKSet,jwtVerify} from 'jose';
import jsQR from 'jsqr';
import {PNG} from 'pngjs';
import {nativeAction,popupResult,sealNativeCookie,openNativeCookie} from '../../src/lib/native-login';
const require=createRequire(import.meta.url),{build}=require('esbuild');
const issuer='http://localhost:43827',servers:Server[]=[],jwk=createRemoteJWKSet(new URL(issuer+'/oidc/jwks'));
const siblings=resolve(process.cwd(),'..');
const tools=[{id:'signal',port:44000,callback:'/api/kagimo/callback',widget:'app/native-kagimo-login.tsx'},{id:'upmo',port:44001,callback:'/api/auth/callback',widget:'components/native-kagimo-login.tsx'},{id:'milqa',port:44002,callback:'/api/auth/callback',widget:'components/native-kagimo-login.tsx'}];
test.beforeAll(async()=>{
 for(const tool of tools){
  const helper=tool.id==='signal'?'lib/native-login.ts':tool.id==='upmo'?'lib/server/native-login.ts':'lib/auth/native-login.ts';
  if(tool.id==='signal')expect(await readFile(resolve(siblings,tool.id,helper),'utf8')).toBe(await readFile('src/lib/native-login.ts','utf8'));
  const origin=`http://localhost:${tool.port}`,callback=origin+tool.callback,key=randomBytes(32),sessions=new Map<string,{company?:string;refresh?:string}>();
  const bundle=await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{NativeKagimoLogin}from '${siblings}/${tool.id}/${tool.widget}';createRoot(document.getElementById('app')).render(React.createElement(NativeKagimoLogin,{endpoint:'/native',successPath:'/workspace'}));`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,jsx:'automatic',loader:{'.css':'empty','.module.css':'empty'},write:false,define:{'process.env.NODE_ENV':'"production"'},alias:{react:require.resolve('react').replace(/\/index\.js$/,''), 'react-dom/client':require.resolve('react-dom/client')},plugins:[{name:'fixture-next-image',setup(builder:any){builder.onResolve({filter:/^next\/image$/},()=>({path:'image',namespace:'fixture'}));builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:"import React from 'react';export default function Image({unoptimized,...props}){return React.createElement('img',props)}",loader:'jsx',resolveDir:process.cwd()}));}}],logLevel:'silent'});
  const server=createServer(async(req,res)=>{try{
   const url=new URL(req.url!,origin),jar=new Map((req.headers.cookie||'').split(';').map(s=>{const i=s.indexOf('=');return [s.slice(0,i).trim(),s.slice(i+1)];})),set:string[]=[];
   const put=(name:string,value:string,ttl=120)=>{jar.set(name,value);set.push(`${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${ttl}`);};
   const finish=async(returned:string)=>{
    const flow=JSON.parse(openNativeCookie(jar.get('rp-flow')!,key,origin)),target=new URL(returned);if(target.searchParams.get('state')!==flow.state)throw Error('state');
    const response=await fetch(issuer+'/oidc/token',{method:'POST',body:new URLSearchParams({grant_type:'authorization_code',client_id:tool.id,code:target.searchParams.get('code')!,redirect_uri:callback,code_verifier:flow.verifier})});const tokens=await response.json();if(!response.ok)throw Error(JSON.stringify(tokens));
    const {payload}=await jwtVerify(tokens.id_token,jwk,{issuer,audience:tool.id});if(payload.nonce!==flow.nonce)throw Error('nonce');if(tool.id==='milqa'&&payload.role!=='authenticated')throw Error('assurance');
    const info=await fetch(issuer+'/oidc/me',{headers:{Authorization:`Bearer ${tokens.access_token}`}});const identity=await info.json();if(!info.ok||identity.email!==`native-${tool.id}@example.invalid`)throw Error('userinfo');
    if(tool.id==='signal'&&identity.organizations.length!==1)throw Error('company_not_fixed');
    const session=randomBytes(32).toString('hex');sessions.set(session,{company:identity.organizations?.[0]?.name,refresh:tokens.refresh_token});put('tool-session',session);put('rp-flow','',0);
   };
   let response:Response;
   if(url.pathname==='/native'){
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    response=await nativeAction(new Request(url,{method:'POST',headers:{Origin:String(req.headers.origin||'')},body:Buffer.concat(chunks)}),{issuer,origin,callback,clientId:tool.id,
     start:async()=>{const state=randomBytes(32).toString('hex'),nonce=randomBytes(32).toString('hex'),verifier=randomBytes(32).toString('base64url');put('rp-flow',sealNativeCookie(JSON.stringify({state,nonce,verifier}),key,origin));return issuer+'/oidc/auth?'+new URLSearchParams({client_id:tool.id,redirect_uri:callback,response_type:'code',scope:tool.id==='signal'?'openid profile email offline_access':tool.id==='milqa'?'openid profile email milqa':'openid profile email',state,nonce,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',prompt:'login consent',max_age:'600',...(tool.id==='milqa'?{claims:JSON.stringify({id_token:{milqa:{essential:true},role:{essential:true}},userinfo:{milqa:{essential:true},role:{essential:true}}})}:{})});},
     finish,read:async()=>jar.get('native'),write:async(value,ttl)=>put('native',value,ttl),protect:value=>sealNativeCookie(value,key,origin),reveal:value=>openNativeCookie(value,key,origin),markPopup:async state=>put('popup',state)});
   }else if(url.pathname===tool.callback){await finish(url.href);if(jar.get('popup')!==url.searchParams.get('state'))throw Error('popup');response=popupResult(origin,url.searchParams.get('state')!,true,'/workspace');}
   else if(url.pathname==='/widget.js')response=new Response(bundle.outputFiles[0].text,{headers:{'Content-Type':'text/javascript'}});
   else if(url.pathname==='/refresh-check'){
    const prior=sessions.get(jar.get('tool-session')||'');if(!prior?.refresh)throw Error('missing-refresh');
    const token=await fetch(issuer+'/oidc/token',{method:'POST',body:new URLSearchParams({grant_type:'refresh_token',client_id:tool.id,refresh_token:prior.refresh})});const refreshed=await token.json();if(!token.ok)throw Error('refresh failed');
    const userinfo=await fetch(issuer+'/oidc/me',{headers:{Authorization:`Bearer ${refreshed.access_token}`}});const current=await userinfo.json();response=Response.json({organizations:current.organizations});
   }
   else if(url.pathname==='/workspace')response=new Response(sessions.has(jar.get('tool-session')||'')?'Logged in '+tool.id+' '+(sessions.get(jar.get('tool-session')||'')?.company||''):'Unauthorized',{status:sessions.has(jar.get('tool-session')||'')?200:401});
   else response=new Response('<!doctype html><html><meta charset="utf-8"><div id="app"></div><script src="/widget.js"></script></html>',{headers:{'Content-Type':'text/html'}});
   res.writeHead(response.status,{...Object.fromEntries(response.headers),...(set.length?{'Set-Cookie':set}:{})});res.end(Buffer.from(await response.arrayBuffer()));
  }catch(error){res.writeHead(500);res.end(String(error));}});
  await new Promise<void>(resolve=>server.listen(tool.port,resolve));servers.push(server);
 }
});
test.afterAll(async()=>{for(const server of servers)await new Promise<void>(resolve=>server.close(()=>resolve()));});
for(const tool of tools)test(`${tool.id}: inline QR and popup passkey return a verified session to the original tool`,async({page,browser})=>{
 page.on('pageerror',error=>console.error('Browser error:',error.message));
 const phone=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'});
 try{
  const mobile=await phone.newPage(),cdp=await phone.newCDPSession(mobile);await cdp.send('WebAuthn.enable');
  const {authenticatorId}=await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
  await mobile.goto(issuer+`/invite#token=native-${tool.id}-invitation`);await mobile.getByRole('button',{name:'この端末を登録',exact:true}).click();await expect(mobile.getByRole('heading',{name:'登録できました'})).toBeVisible();
  const origin=`http://localhost:${tool.port}`;await page.goto(origin);const qr=page.getByAltText('スマホで本人確認するログイン用QRコード');await expect(qr).toBeVisible();
  const image=PNG.sync.read(Buffer.from((await qr.getAttribute('src'))!.split(',')[1],'base64')),qrURL=jsQR(new Uint8ClampedArray(image.data),image.width,image.height)!.data;
  const number=(await page.locator('strong[aria-label^="確認番号"]').textContent())!;
  await mobile.goto(qrURL);await mobile.getByLabel('PCに表示されている2桁の番号を入力',{exact:true}).fill(number);await mobile.getByRole('button',{name:'本人確認してログイン'}).click();await expect(mobile.getByRole('heading',{name:'ログインを承認しました'})).toBeVisible();
  if(tool.id==='signal'){
   await expect(page.getByRole('heading',{name:'どの会社のSignalを開きますか？'})).toBeVisible();
   await expect(page.getByRole('button',{name:'この会社のSignalを開く'})).toBeDisabled();
   expect(new URL(page.url()).origin).toBe(origin);
   await page.getByRole('radio',{name:'MOGCIA',exact:true}).check();await page.getByRole('button',{name:'この会社のSignalを開く'}).click();
  }
  await expect(page).toHaveURL(origin+'/workspace');await expect(page.getByText('Logged in '+tool.id)).toBeVisible();
  expect((await page.context().cookies()).find(c=>c.name==='tool-session')?.httpOnly).toBe(true);
  const originalSession=(await page.context().cookies()).find(c=>c.name==='tool-session')!.value;
  if(tool.id==='signal')await expect(page.getByText('Logged in signal MOGCIA',{exact:true})).toBeVisible();
  await page.context().clearCookies();await page.goto(origin);await expect(qr).toBeVisible();
  // Messages from another window cannot finish this login.
  await page.evaluate(()=>window.postMessage({type:'kagimo:login',state:'forged',ok:true},location.origin));expect(page.url()).toBe(origin+'/');
  const opened=page.waitForEvent('popup');await page.getByRole('button',{name:/このPCのパスキーで(?:認証|ログイン)/}).click();const popup=await opened;
  const popupCDP=await page.context().newCDPSession(popup);await popupCDP.send('WebAuthn.enable');const key=await popupCDP.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
  for(const credential of (await cdp.send('WebAuthn.getCredentials',{authenticatorId})).credentials)await popupCDP.send('WebAuthn.addCredential',{authenticatorId:key.authenticatorId,credential});
  await expect(popup.getByRole('button',{name:'パスキーでログイン',exact:true})).toBeVisible();expect(new URL(page.url()).origin).toBe(origin);await popup.getByRole('button',{name:'パスキーでログイン',exact:true}).click();
  if(tool.id==='signal'){
   await expect(popup.getByRole('heading',{name:'どの会社のSignalを開きますか？'})).toBeVisible();
   await expect(popup.getByRole('button',{name:'この会社のSignalを開く'})).toBeDisabled();
   expect(new URL(popup.url()).origin).toBe(issuer);expect(new URL(page.url()).origin).toBe(origin);
   await popup.getByRole('radio',{name:'B社',exact:true}).check();await popup.getByRole('button',{name:'この会社のSignalを開く'}).click();
  }
  await expect(page).toHaveURL(origin+'/workspace');await expect(page.getByText('Logged in '+tool.id)).toBeVisible();await expect.poll(()=>popup.isClosed()).toBe(true);
  if(tool.id==='signal'){
   await expect(page.getByText('Logged in signal B社',{exact:true})).toBeVisible();
   const refreshed=await page.request.get(origin+'/refresh-check',{headers:{Cookie:'tool-session='+originalSession}});
   expect(refreshed.status()).toBe(200);expect((await refreshed.json()).organizations.map((o:any)=>o.name)).toEqual(['MOGCIA']);
  }
 }finally{await phone.close();}
});

test('blocked popup and expired QR keep the user on the tool with a retry',async({page})=>{
 await page.route('**/native',async route=>{const body=route.request().postDataJSON();return route.fulfill({json:body.action==='qr'?{id:'expired',number:42,qr:'data:image/png;base64,iVBORw0KGgo=',expiresAt:new Date(Date.now()+1000).toISOString()}:{status:'expired'}});});
 await page.goto('http://localhost:44000');await expect(page.getByAltText('スマホで本人確認するログイン用QRコード')).toBeVisible();
 await page.evaluate(()=>{window.open=()=>null;});await page.getByRole('button',{name:/このPCのパスキーで(?:認証|ログイン)/}).click();await expect(page.getByRole('alert')).toContainText('ポップアップを許可');
 await expect(page.getByRole('alert')).toContainText('有効期限が切れました');await expect(page.getByRole('button',{name:/スマホ用のQRを表示|QRコードを表示/})).toBeEnabled();expect(page.url()).toBe('http://localhost:44000/');
});
