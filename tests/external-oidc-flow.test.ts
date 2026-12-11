import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {generateKeyPairSync,randomBytes,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {importJWK,jwtVerify} from 'jose';

test('registered confidential OIDC client uses PKCE and hashed secret; membership deletion revokes userinfo and refresh',async()=>{
 const server=createServer();await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const issuer=`http://127.0.0.1:${(server.address() as any).port}`;
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 Object.assign(process.env,{APP_ORIGIN:issuer,NODE_ENV:'development',LOCAL_DATABASE:'embedded',LOCAL_DATABASE_PATH:'memory://',OIDC_COOKIE_KEYS:randomBytes(48).toString('hex'),OIDC_JWKS:JSON.stringify({keys:[{...privateKey.export({format:'jwk'}),kid:'external-test',alg:'RS256',use:'sig'}]}),SIGNAL_REDIRECT_URI:'http://localhost:4000/callback',INTEGRATION_ALLOWED_HOSTS:'external.example'});
 const {query,closeDatabase}=await import('../src/lib/db');const {handleIdentity}=await import('../src/lib/oidc-handler');const {createIntegration,syncProduct,contractMembers}=await import('../src/lib/staff-products');const {hash}=await import('../src/lib/core');
 server.on('request',(req,res)=>{void handleIdentity(req,res).then(ok=>{if(!ok)res.writeHead(404).end();}).catch(e=>{console.error(e);res.writeHead(500).end('test failed');});});
 try{
  for(const f of ['001-init','002-contracts','003-contracts-step2','004-staff-auth-time','005-operations','006-staff-onboarding','012-admin-integrations'])await query(await readFile(`db/${f}.sql`,'utf8'));
  const org=(await query("INSERT INTO organizations(name) VALUES('External company') RETURNING id")).rows[0].id;
  const user=(await query("INSERT INTO users(name,email) VALUES('External user','external@example.invalid') RETURNING id")).rows[0].id;
  const actor={user_id:user,role:'owner',products:[],auth_at:new Date()};
  await query('INSERT INTO memberships(user_id,organization_id) VALUES($1,$2)',[user,org]);
  const integration=await createIntegration(actor,{slug:'external-test',name:'External system',connectionType:'oidc',redirectUri:'https://external.example/callback',scopes:'openid profile email offline_access'});
  await syncProduct(actor,'external-test',(async()=>new Response(null,{status:200})) as typeof fetch);
  const contract=(await query("INSERT INTO subscriptions(organization_id,product_id,starts_on) VALUES($1,'external-test','2020-01-01') RETURNING id",[org])).rows[0].id;
  await contractMembers(actor,contract,{action:'add',userId:user,role:'editor'});
  const credential=(await query("INSERT INTO credentials(user_id,credential_id,public_key,sign_count,device_name) VALUES($1,'external-fixture',$2,0,'test') RETURNING id",[user,Buffer.from([1])])).rows[0].id;
  const discovery=await (await fetch(issuer+'/.well-known/openid-configuration')).json();assert.deepEqual(discovery.code_challenge_methods_supported,['S256']);assert.ok(!discovery.grant_types_supported.includes('password'));
  const verifier=randomBytes(32).toString('base64url'),jar=new Map<string,string>();
  async function request(path:string,init:RequestInit={}){const response=await fetch(new URL(path,issuer),{...init,redirect:'manual',headers:{...Object.fromEntries(new Headers(init.headers)),cookie:[...jar].map(([k,v])=>`${k}=${v}`).join(';')}});for(const cookie of response.headers.getSetCookie()){const pair=cookie.split(';')[0],at=pair.indexOf('=');jar.set(pair.slice(0,at),pair.slice(at+1));}return response;}
  const params=new URLSearchParams({client_id:integration.clientId!,redirect_uri:'https://external.example/callback',response_type:'code',scope:'openid profile email offline_access',state:'external-state',nonce:'external-nonce',code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',prompt:'login consent'});
  const auth=await request('/authorize?'+params);assert.equal(auth.status,303,await auth.clone().text());
  const interaction=auth.headers.get('location')!;await request(interaction);const uid=interaction.split('/').pop()!;
  const sessionToken=randomBytes(32).toString('base64url');jar.set('kg_session',sessionToken);await query("INSERT INTO sessions(user_id,credential_id,token_hash,kind,device_name,expires_at) VALUES($1,$2,$3,'mobile','test',now()+interval '1 hour')",[user,credential,hash(sessionToken)]);
  await query('DELETE FROM contract_members WHERE contract_id=$1',[contract]);assert.equal((await request(`/interaction/${uid}/finish`)).status,403);await contractMembers(actor,contract,{action:'add',userId:user,role:'editor'});
  let response=await request(`/interaction/${uid}/finish`),code='';
  for(let i=0;i<6;i++){const location=response.headers.get('location');assert.ok(location,await response.clone().text());if(location.startsWith('https://external.example/callback')){const callback=new URL(location);assert.equal(callback.searchParams.get('state'),'external-state');code=callback.searchParams.get('code')||'';break;}response=await request(location);}
  assert.ok(code);
  const body=new URLSearchParams({grant_type:'authorization_code',code,redirect_uri:'https://external.example/callback',code_verifier:verifier});
  const wrong=await fetch(issuer+'/token',{method:'POST',body,headers:{Authorization:'Basic '+Buffer.from(`${integration.clientId}:wrong`).toString('base64')}});assert.equal(wrong.status,401);
  const exchanged=await fetch(issuer+'/token',{method:'POST',body,headers:{Authorization:'Basic '+Buffer.from(`${integration.clientId}:${integration.clientSecret}`).toString('base64')}});const tokens=await exchanged.json();assert.equal(exchanged.status,200,JSON.stringify(tokens));assert.ok(tokens.refresh_token);
  const verified=await jwtVerify(tokens.id_token,await importJWK({...publicKey.export({format:'jwk'}),alg:'RS256'}),{issuer,audience:integration.clientId});assert.equal(verified.payload.org_id,org);assert.equal(verified.payload.role,'editor');assert.equal(verified.payload.nonce,'external-nonce');
  const info=()=>fetch(issuer+'/userinfo',{headers:{Authorization:`Bearer ${tokens.access_token}`}});assert.equal((await info()).status,200);
  await contractMembers(actor,contract,{action:'remove',userId:user});assert.notEqual((await info()).status,200);
  const refreshed=await fetch(issuer+'/token',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(`${integration.clientId}:${integration.clientSecret}`).toString('base64')},body:new URLSearchParams({grant_type:'refresh_token',refresh_token:tokens.refresh_token})});assert.notEqual(refreshed.status,200);
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));await closeDatabase();}
});
