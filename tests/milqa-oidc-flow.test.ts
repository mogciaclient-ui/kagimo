import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {generateKeyPairSync,randomBytes,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {jwtVerify,importJWK} from 'jose';

test('real OIDC provider keeps Signal working and binds milqa claims to a fresh UV ceremony and live company access',async()=>{
 const server=createServer();
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const address=server.address() as {port:number};const issuer=`http://127.0.0.1:${address.port}`;
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const signing={...privateKey.export({format:'jwk'}),kid:'test-key',alg:'RS256',use:'sig'};
 Object.assign(process.env,{NODE_ENV:'development',APP_ORIGIN:issuer,LOCAL_DATABASE:'embedded',LOCAL_DATABASE_PATH:'memory://',OIDC_COOKIE_KEYS:randomBytes(48).toString('base64url'),OIDC_JWKS:JSON.stringify({keys:[signing]}),SIGNAL_CLIENT_ID:'signal',SIGNAL_REDIRECT_URI:'http://localhost:4000/callback',MILQA_OIDC_ENABLED:'1',MILQA_CLIENT_ID:'milqa',MILQA_REDIRECT_URI:'http://localhost:3000/api/auth/callback'});
 const {query,closeDatabase}=await import('../src/lib/db');
 const {handleIdentity}=await import('../src/lib/oidc-handler');
 const {hash}=await import('../src/lib/core');
 const {bindMilqaSession}=await import('../src/lib/milqa-identity');
 const {registerMilqaProduct}=await import('../src/lib/milqa-registration');
 server.on('request',(req,res)=>{void handleIdentity(req,res).then(handled=>{if(!handled){res.writeHead(404);res.end();}}).catch(()=>{res.writeHead(500);res.end('test identity handler failed');});});
 try{
  for(const name of ['001-init','002-contracts','003-contracts-step2','004-staff-auth-time','005-operations','006-staff-onboarding','007-social-account-limits','008-milqa-identity','009-milqa-session-window'])await query(await readFile(`db/${name}.sql`,'utf8'));
  await registerMilqaProduct({query},process.env);
  const {createProvider}=await import('../src/lib/oidc');
  const redirect=process.env.MILQA_REDIRECT_URI;
  for(const setting of ['disabled','invalid']){
   process.env.MILQA_OIDC_ENABLED=setting==='disabled'?'0':'1';
   process.env.MILQA_REDIRECT_URI='invalid';
   const signalOnly=createProvider(issuer)!;
   assert.ok(await signalOnly.Client.find('signal'),'optional milqa misconfiguration must not stop Signal');
   assert.equal(await signalOnly.Client.find('milqa'),undefined);
  }
  process.env.MILQA_OIDC_ENABLED='1';process.env.MILQA_REDIRECT_URI=redirect;
  const user=(await query("INSERT INTO users(name,email) VALUES('Dual product user','oidc@example.invalid') RETURNING id")).rows[0].id;
  const org=(await query("INSERT INTO organizations(name) VALUES('OIDC company') RETURNING id")).rows[0].id;
  const member=(await query('INSERT INTO memberships(user_id,organization_id) VALUES($1,$2) RETURNING id',[user,org])).rows[0].id;
  await query("INSERT INTO product_roles(membership_id,product,role) VALUES($1,'signal','owner'),($1,'milqa','viewer')",[member]);
  await query("INSERT INTO subscriptions(organization_id,product_id,starts_on) VALUES($1,'milqa','2020-01-01')",[org]);
  const credential=(await query("INSERT INTO credentials(user_id,credential_id,public_key,sign_count,device_name) VALUES($1,'http-fixture-key',$2,0,'fixture') RETURNING id",[user,new Uint8Array([1])])).rows[0].id;
  process.env.MILQA_LOCAL_LOGIN_ENABLED='1';
  const localProvider=createProvider(issuer)!;
  assert.equal((await localProvider.Client.find('milqa'))?.redirectUriAllowed('http://127.0.0.1:3030/api/auth/callback'),true);
  assert.equal((await localProvider.Client.find('milqa'))?.redirectUriAllowed('http://127.0.0.1:3031/api/auth/callback'),false);
  assert.equal((await localProvider.Client.find('milqa'))?.redirectUriAllowed('http://evil.example/api/auth/callback'),false);
  async function flow(client:string,proof:boolean){
   const callback=client==='signal'?process.env.SIGNAL_REDIRECT_URI!:'http://127.0.0.1:3030/api/auth/callback';
   const verifier=randomBytes(32).toString('base64url'),nonce=randomBytes(32).toString('base64url');
   const jar=new Map<string,string>();
   async function request(path:string,init:RequestInit={}){
    const res=await fetch(new URL(path,issuer),{...init,redirect:'manual',headers:{...Object.fromEntries(new Headers(init.headers)),cookie:[...jar].map(([k,v])=>`${k}=${v}`).join(';')}});
    for(const item of res.headers.getSetCookie()){const pair=item.split(';')[0];const i=pair.indexOf('=');jar.set(pair.slice(0,i),pair.slice(i+1));}
    return res;
   }
   const params=new URLSearchParams({client_id:client,redirect_uri:callback,response_type:'code',scope:client==='signal'?'openid profile email offline_access':'openid profile email milqa',state:'test-state',nonce,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',prompt:client==='signal'?'login consent':'login',max_age:'600',...(client==='milqa'?{claims:JSON.stringify({id_token:{milqa:{essential:true},role:{essential:true}},userinfo:{milqa:{essential:true},role:{essential:true}}})}:{})});
   let response=await request('/oidc/auth?'+params);assert.equal(response.status,303,await response.clone().text());
   const interactionPath=response.headers.get('location')!;const uid=interactionPath.split('/').pop()!;
   response=await request(interactionPath);assert.equal(response.status,303);assert.equal(response.headers.get('location'),client==='milqa'?'/login?product=milqa':'/login');
   const token=randomBytes(32).toString('base64url');jar.set('kg_session',token);
   const session=(await query("INSERT INTO sessions(token_hash,user_id,credential_id,device_name,kind,expires_at) VALUES($1,$2,$3,'fixture','pc',now()+interval '1 hour') RETURNING id",[hash(token),user,credential])).rows[0].id;
   if(proof)await bindMilqaSession(token,uid,new Date(Date.now()-1000));
   response=await request(`/interaction/${uid}/finish`);
   if(client==='milqa'&&!proof){assert.equal(response.headers.get('location'),client==='milqa'?'/login?product=milqa':'/login');return null;}
   for(let n=0;n<5;n++){
    const location=response.headers.get('location');assert.ok(location,`status=${response.status}; url=${response.url}; body=${await response.clone().text()}`);
    if(location.startsWith(callback)){
     const returned=new URL(location);assert.equal(returned.searchParams.get('state'),'test-state');assert.ok(returned.searchParams.get('code'),returned.search);
     const body=new URLSearchParams({grant_type:'authorization_code',client_id:client,code:returned.searchParams.get('code')!,redirect_uri:callback,code_verifier:verifier});
     const tokenResponse=await fetch(issuer+'/oidc/token',{method:'POST',body});const tokens=await tokenResponse.json();assert.equal(tokenResponse.status,200,JSON.stringify(tokens));
     const verified=await jwtVerify(tokens.id_token,await importJWK({...publicKey.export({format:'jwk'}),alg:'RS256'}),{issuer,audience:client});assert.equal(verified.payload.nonce,nonce);
     const replay=()=>fetch(issuer+'/oidc/token',{method:'POST',body});
     const info=async()=>fetch(issuer+'/oidc/me',{headers:{authorization:`Bearer ${tokens.access_token}`}});
     return {tokens,claims:verified.payload,info,session,replay};
    }
    response=await request(location);
   }
   throw Error('callback not reached');
  }
  const signal=await flow('signal',false);assert.ok(signal?.tokens.refresh_token);assert.equal(signal?.claims.milqa,undefined);assert.equal(signal?.claims.role,undefined);
  const signalInfo=await (await signal!.info()).json();assert.deepEqual(signalInfo.organizations,[{id:org,name:'OIDC company',role:'owner'}]);
  await flow('milqa',false);
  const milqa=await flow('milqa',true);assert.ok(milqa);assert.equal(milqa.tokens.refresh_token,undefined);
  assert.equal(milqa.claims.role,'authenticated');
  assert.equal(milqa.tokens.expires_in,3600);assert.equal(milqa.claims.exp!-milqa.claims.iat!,3600);
  assert.equal(signal!.tokens.expires_in,600);assert.equal(signal!.claims.exp!-signal!.claims.iat!,600);
  const signed=milqa.claims.milqa as any;assert.equal(signed.assurance.acr,'urn:kagimo:acr:webauthn-uv');assert.deepEqual(signed.organizations,[{id:org,name:'OIDC company',role:'viewer'}]);
  const current=await (await milqa.info()).json();assert.deepEqual(current.milqa,signed);assert.equal(current.organizations,undefined);assert.equal(current.platform_role,undefined);
  await query("UPDATE product_roles SET role='approver' WHERE membership_id=$1 AND product='milqa'",[member]);assert.equal((await (await milqa.info()).json()).milqa.organizations[0].role,'approver');
  await query('UPDATE sessions SET revoked_at=now() WHERE id=$1',[milqa.session]);assert.notEqual((await milqa.info()).status,200);assert.equal((await signal!.info()).status,200,'Signal token unaffected by milqa session revocation');
  assert.equal((await milqa.replay()).status,400,'code replay denied');
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));await closeDatabase();}
});
