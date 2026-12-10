import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {Pool} from 'pg';
import {createPgConfig} from '@electric-sql/pglite/node-postgres';
import {milqaClient,optionalMilqaClient,milqaAccess,milqaInteraction,bindMilqaSession,milqaSession,milqaClaims,MILQA_ACR} from '../src/lib/milqa-identity';
import {registerMilqaProduct} from '../src/lib/milqa-registration';
import {hash} from '../src/lib/core';
import {signalAccess} from '../src/lib/signal-access';
const env={NODE_ENV:'development',MILQA_OIDC_ENABLED:'1',MILQA_CLIENT_ID:'milqa',MILQA_REDIRECT_URI:'http://localhost:3000/api/auth/callback'} as NodeJS.ProcessEnv;
test('milqa registration is explicit, exact and disabled by default',()=>{
 assert.equal(milqaClient({NODE_ENV:'development'}),null);
 for(const override of [{MILQA_CLIENT_ID:'signal'},{MILQA_REDIRECT_URI:'https://tool.example/other'},{MILQA_REDIRECT_URI:'https://tool.example/api/auth/callback?next=evil'},{NODE_ENV:'production' as const}])assert.throws(()=>milqaClient({...env,...override}));
 assert.equal(optionalMilqaClient({...env,MILQA_REDIRECT_URI:'invalid'}),null);
 assert.deepEqual(milqaClient(env)?.grant_types,['authorization_code']);
});
test('local milqa callback requires explicit opt-in and adds only one fixed loopback URL',()=>{
 const production={NODE_ENV:'production',MILQA_OIDC_ENABLED:'1',MILQA_REDIRECT_URI:'https://www.milqa.me/api/auth/callback'} as NodeJS.ProcessEnv;
 assert.deepEqual(milqaClient(production)?.redirect_uris,['https://www.milqa.me/api/auth/callback']);
 assert.deepEqual(milqaClient({...production,MILQA_LOCAL_LOGIN_ENABLED:'1'})?.redirect_uris,['https://www.milqa.me/api/auth/callback','http://127.0.0.1:3030/api/auth/callback']);
});
test('milqa company access, proof and registration are separate from Signal and stop immediately on revocation',async()=>{
 const db=new PGlite('memory://',{extensions:{pgcrypto}}),pool=new Pool({...createPgConfig(db),max:1});
 try{
  for(const f of ['001-init','002-contracts','003-contracts-step2','004-staff-auth-time','005-operations','006-staff-onboarding','007-social-account-limits'])await db.exec(await readFile(`db/${f}.sql`,'utf8'));
  const signalBefore=(await db.query("SELECT * FROM products WHERE id='signal'")).rows;
  await db.exec(await readFile('db/008-milqa-identity.sql','utf8'));await db.exec(await readFile('db/009-milqa-session-window.sql','utf8'));
  await db.exec(await readFile('db/008-milqa-identity.sql','utf8'));await db.exec(await readFile('db/009-milqa-session-window.sql','utf8'));
  await registerMilqaProduct(pool,env);await registerMilqaProduct(pool,env);
  assert.deepEqual((await db.query("SELECT * FROM products WHERE id='signal'")).rows,signalBefore);
  await assert.rejects(registerMilqaProduct(pool,{...env,MILQA_REDIRECT_URI:'https://another.example/api/auth/callback'}));
  const user=(await db.query<{id:string}>("INSERT INTO users(name,email) VALUES('milqa user','milqa@example.invalid') RETURNING id")).rows[0].id;
  const operator=(await db.query<{id:string}>("INSERT INTO users(name,email) VALUES('Signal owner','operator@example.invalid') RETURNING id")).rows[0].id;
  await db.query("INSERT INTO staff(user_id,role) VALUES($1,'owner')",[operator]);
  const companies:string[]=[];
  for(const name of ['A','B']){
   const org=(await db.query<{id:string}>('INSERT INTO organizations(name) VALUES($1) RETURNING id',[name])).rows[0].id;companies.push(org);
   const member=(await db.query<{id:string}>('INSERT INTO memberships(organization_id,user_id) VALUES($1,$2) RETURNING id',[org,user])).rows[0].id;
   await db.query("INSERT INTO product_roles(membership_id,product,role) VALUES($1,'milqa',$2)",[member,name==='A'?'owner':'viewer']);
   await db.query("INSERT INTO subscriptions(organization_id,product_id,starts_on) VALUES($1,'milqa','2020-01-01')",[org]);
  }
  assert.equal(await milqaAccess(operator,pool),null);
  assert.equal(await signalAccess(user,pool,{NODE_ENV:'production'}),null);
  assert.deepEqual((await milqaAccess(user,pool))?.organizations.map(o=>[o.id,o.role]),[[companies[0],'owner'],[companies[1],'viewer']].sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
  await db.query("UPDATE organizations SET auth_policy='mobile' WHERE id=$1",[companies[1]]);
  assert.deepEqual((await milqaAccess(user,pool,false))?.organizations.map(o=>o.id),[companies[0]]);
  await db.query("INSERT INTO oidc_store(model,id,payload,expires_at) VALUES('Interaction','bound-interaction', $1,now()+interval '5 minutes')",[JSON.stringify({params:{client_id:'milqa',redirect_uri:env.MILQA_REDIRECT_URI}})]);
  assert.equal((await milqaInteraction('bound-interaction',pool,env))?.product,'milqa');
  assert.equal(await milqaInteraction('other',pool,env),null);
  assert.equal(await milqaInteraction('bound-interaction',pool,{...env,MILQA_OIDC_ENABLED:'0'}),null);
  const key=(await db.query<{id:string}>("INSERT INTO credentials(user_id,credential_id,public_key,sign_count,device_name) VALUES($1,'test-key',$2,0,'fixture') RETURNING id",[user,new Uint8Array([1])])).rows[0].id;
  const session=(await db.query<{id:string}>("INSERT INTO sessions(token_hash,user_id,credential_id,device_name,kind,expires_at) VALUES($1,$2,$3,'fixture','pc',now()+interval '1 hour') RETURNING id",[hash('test-token'),user,key])).rows[0].id;
  assert.equal(await milqaSession('test-token','bound-interaction',pool),null,'legacy/registration sessions are not MFA proof');
  await assert.rejects(bindMilqaSession('test-token','bound-interaction',new Date(Date.now()-61000),pool));
  await bindMilqaSession('test-token','bound-interaction',new Date(Date.now()-1000),pool);
  assert.ok(await milqaSession('test-token','bound-interaction',pool));assert.equal(await milqaSession('test-token','other',pool),null);
  await db.query("INSERT INTO milqa_oidc_grants(grant_id,session_id,verified_at) SELECT 'test-grant',session_id,verified_at FROM milqa_session_proofs WHERE session_id=$1",[session]);
  const claims=await milqaClaims(user,'test-grant',pool);assert.equal(claims?.milqa.assurance.acr,MILQA_ACR);assert.equal(claims?.milqa.organizations.length,1);assert.equal('platform_role' in claims!,false);
  assert.equal(await milqaClaims(operator,'test-grant',pool),null);
  await db.query("UPDATE milqa_oidc_grants SET verified_at=now()-interval '20 minutes',last_seen_at=now()-interval '5 minutes'");
  assert.ok(await milqaClaims(user,'test-grant',pool),'active MFA session survives original ten-minute cutoff');
  await db.query("UPDATE milqa_oidc_grants SET last_seen_at=now()-interval '31 minutes'");
  assert.equal(await milqaClaims(user,'test-grant',pool),null,'idle grant rejected');
  assert.equal(await milqaClaims(user,'test-grant',pool),null,'repeated requests cannot resurrect idle grant');
  await db.query("UPDATE milqa_oidc_grants SET verified_at=now()-interval '1 minute',last_seen_at=now()");
  await db.query("UPDATE milqa_session_proofs SET via_qr=true WHERE session_id=$1",[session]);assert.equal((await milqaClaims(user,'test-grant',pool))?.milqa.organizations.length,2);
  await db.query("UPDATE subscriptions SET status='suspended' WHERE organization_id=$1 AND product_id='milqa'",[companies[1]]);assert.equal((await milqaClaims(user,'test-grant',pool))?.milqa.organizations.length,1);
  await db.query("UPDATE product_roles SET role='viewer' WHERE membership_id IN (SELECT id FROM memberships WHERE organization_id=$1)",[companies[0]]);assert.equal((await milqaClaims(user,'test-grant',pool))?.milqa.organizations[0].role,'viewer');
  for(const [table,column,value,where,id] of [['credentials','revoked_at',new Date(),'id',key],['sessions','revoked_at',new Date(),'id',session],['users','status','suspended','id',user],['memberships','status','suspended','organization_id',companies[0]],['organizations','status','suspended','id',companies[0]]] as const){
   await db.query(`UPDATE ${table} SET ${column}=$1 WHERE ${where}=$2`,[value,id]);assert.equal(await milqaClaims(user,'test-grant',pool),null,table);
   await db.query(`UPDATE ${table} SET ${column}=$1 WHERE ${where}=$2`,[column==='status'?'active':null,id]);
  }
  await db.query("UPDATE milqa_oidc_grants SET verified_at=now()-interval '61 minutes'");assert.equal(await milqaClaims(user,'test-grant',pool),null);
  assert.deepEqual((await db.query("SELECT * FROM products WHERE id='signal'")).rows,signalBefore);
 }finally{await pool.end();await db.close();}
});
