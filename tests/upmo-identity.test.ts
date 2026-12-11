import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {Pool} from 'pg';
import {createPgConfig} from '@electric-sql/pglite/node-postgres';
import {upmoClient,optionalUpmoClient,upmoAccess,upmoInteraction,bindUpmoSession,upmoSession,upmoClaims,UPMO_ACR} from '../src/lib/upmo-identity';
import {registerUpmoProduct} from '../src/lib/upmo-registration';
import {hash} from '../src/lib/core';
import {signalAccess} from '../src/lib/signal-access';
const env={NODE_ENV:'development',UPMO_OIDC_ENABLED:'1',UPMO_CLIENT_ID:'upmo',UPMO_REDIRECT_URI:'http://localhost:3000/api/auth/callback'} as NodeJS.ProcessEnv;
test('upmo registration is explicit, exact and disabled by default',()=>{
 assert.equal(upmoClient({NODE_ENV:'development'}),null);
 for(const override of [{UPMO_CLIENT_ID:'signal'},{UPMO_CLIENT_ID:'milqa'},{UPMO_REDIRECT_URI:'https://tool.example/other'},{UPMO_REDIRECT_URI:'https://tool.example/api/auth/callback?next=evil'},{NODE_ENV:'production' as const}])assert.throws(()=>upmoClient({...env,...override}));
 assert.equal(optionalUpmoClient({...env,UPMO_REDIRECT_URI:'invalid'}),null);
 assert.deepEqual(upmoClient(env)?.grant_types,['authorization_code']);
});
test('upmo company access, proof and registration are separate from Signal and stop immediately on revocation',async()=>{
 const db=new PGlite('memory://',{extensions:{pgcrypto}}),pool=new Pool({...createPgConfig(db),max:1});
 try{
  for(const f of ['001-init','002-contracts','003-contracts-step2','004-staff-auth-time','005-operations','006-staff-onboarding','007-social-account-limits'])await db.exec(await readFile(`db/${f}.sql`,'utf8'));
  const signalBefore=(await db.query("SELECT * FROM products WHERE id='signal'")).rows;
  await db.exec(await readFile('db/011-upmo-identity.sql','utf8'));
  await db.exec(await readFile('db/011-upmo-identity.sql','utf8'));
  await registerUpmoProduct(pool,env);await registerUpmoProduct(pool,env);
  assert.deepEqual((await db.query("SELECT * FROM products WHERE id='signal'")).rows,signalBefore);
  await assert.rejects(registerUpmoProduct(pool,{...env,UPMO_REDIRECT_URI:'https://another.example/api/auth/callback'}));
  const user=(await db.query<{id:string}>("INSERT INTO users(name,email) VALUES('upmo user','upmo@example.invalid') RETURNING id")).rows[0].id;
  const operator=(await db.query<{id:string}>("INSERT INTO users(name,email) VALUES('Signal owner','operator@example.invalid') RETURNING id")).rows[0].id;
  await db.query("INSERT INTO staff(user_id,role) VALUES($1,'owner')",[operator]);
  const companies:string[]=[];
  for(const name of ['A','B']){
   const org=(await db.query<{id:string}>('INSERT INTO organizations(name) VALUES($1) RETURNING id',[name])).rows[0].id;companies.push(org);
   const member=(await db.query<{id:string}>('INSERT INTO memberships(organization_id,user_id) VALUES($1,$2) RETURNING id',[org,user])).rows[0].id;
   await db.query("INSERT INTO product_roles(membership_id,product,role) VALUES($1,'upmo',$2)",[member,name==='A'?'owner':'viewer']);
   await db.query("INSERT INTO subscriptions(organization_id,product_id,starts_on) VALUES($1,'upmo','2020-01-01')",[org]);
  }
  assert.equal(await upmoAccess(operator,pool),null);
  assert.equal(await signalAccess(user,pool,{NODE_ENV:'production'}),null);
  assert.deepEqual((await upmoAccess(user,pool))?.organizations.map(o=>[o.id,o.role]),[[companies[0],'owner'],[companies[1],'viewer']].sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
  await db.query("UPDATE organizations SET auth_policy='mobile' WHERE id=$1",[companies[1]]);
  assert.deepEqual((await upmoAccess(user,pool,false))?.organizations.map(o=>o.id),[companies[0]]);
  await db.query("INSERT INTO oidc_store(model,id,payload,expires_at) VALUES('Interaction','bound-interaction', $1,now()+interval '5 minutes')",[JSON.stringify({params:{client_id:'upmo',redirect_uri:env.UPMO_REDIRECT_URI}})]);
  assert.equal((await upmoInteraction('bound-interaction',pool,env))?.product,'upmo');
  assert.equal(await upmoInteraction('other',pool,env),null);
  assert.equal(await upmoInteraction('bound-interaction',pool,{...env,UPMO_OIDC_ENABLED:'0'}),null);
  const key=(await db.query<{id:string}>("INSERT INTO credentials(user_id,credential_id,public_key,sign_count,device_name) VALUES($1,'test-key',$2,0,'fixture') RETURNING id",[user,new Uint8Array([1])])).rows[0].id;
  const session=(await db.query<{id:string}>("INSERT INTO sessions(token_hash,user_id,credential_id,device_name,kind,expires_at) VALUES($1,$2,$3,'fixture','pc',now()+interval '1 hour') RETURNING id",[hash('test-token'),user,key])).rows[0].id;
  assert.equal(await upmoSession('test-token','bound-interaction',pool),null,'legacy/registration sessions are not MFA proof');
  await assert.rejects(bindUpmoSession('test-token','bound-interaction',new Date(Date.now()-61000),pool));
  await bindUpmoSession('test-token','bound-interaction',new Date(Date.now()-1000),pool);
  assert.ok(await upmoSession('test-token','bound-interaction',pool));assert.equal(await upmoSession('test-token','other',pool),null);
  await db.query("INSERT INTO upmo_oidc_grants(grant_id,session_id,verified_at) SELECT 'test-grant',session_id,verified_at FROM upmo_session_proofs WHERE session_id=$1",[session]);
  const claims=await upmoClaims(user,'test-grant',pool);assert.equal(claims?.email_verified,true);assert.equal(claims?.sub,user);assert.equal('organizations' in claims!,false);assert.equal('platform_role' in claims!,false);
  assert.equal(await upmoClaims(operator,'test-grant',pool),null);
  await db.query("UPDATE upmo_oidc_grants SET verified_at=now()-interval '20 minutes',last_seen_at=now()-interval '5 minutes'");
  assert.equal(await upmoClaims(user,'test-grant',pool),null,'upmo expires after ten minutes');
  await db.query("UPDATE upmo_oidc_grants SET last_seen_at=now()-interval '31 minutes'");
  assert.equal(await upmoClaims(user,'test-grant',pool),null,'idle grant rejected');
  assert.equal(await upmoClaims(user,'test-grant',pool),null,'repeated requests cannot resurrect idle grant');
  await db.query("UPDATE upmo_oidc_grants SET verified_at=now()-interval '1 minute',last_seen_at=now()");
  await db.query("UPDATE upmo_session_proofs SET via_qr=true WHERE session_id=$1",[session]);assert.ok(await upmoClaims(user,'test-grant',pool));
  await db.query("UPDATE subscriptions SET status='suspended' WHERE organization_id=$1 AND product_id='upmo'",[companies[1]]);assert.ok(await upmoClaims(user,'test-grant',pool));
  await db.query("UPDATE product_roles SET role='viewer' WHERE membership_id IN (SELECT id FROM memberships WHERE organization_id=$1)",[companies[0]]);assert.ok(await upmoClaims(user,'test-grant',pool));
  for(const [table,column,value,where,id] of [['credentials','revoked_at',new Date(),'id',key],['sessions','revoked_at',new Date(),'id',session],['users','status','suspended','id',user],['memberships','status','suspended','organization_id',companies[0]],['organizations','status','suspended','id',companies[0]]] as const){
   await db.query(`UPDATE ${table} SET ${column}=$1 WHERE ${where}=$2`,[value,id]);assert.equal(await upmoClaims(user,'test-grant',pool),null,table);
   await db.query(`UPDATE ${table} SET ${column}=$1 WHERE ${where}=$2`,[column==='status'?'active':null,id]);
  }
  await db.query("UPDATE upmo_oidc_grants SET verified_at=now()-interval '61 minutes'");assert.equal(await upmoClaims(user,'test-grant',pool),null);
  assert.deepEqual((await db.query("SELECT * FROM products WHERE id='signal'")).rows,signalBefore);
 }finally{await pool.end();await db.close();}
});

test('production upmo tables force RLS and allow only the private runtime, without changing existing product grants',async()=>{
 const db=new PGlite('memory://',{extensions:{pgcrypto}});
 try {
  await db.exec(await readFile('db/001-init.sql','utf8'));
  await db.exec(`CREATE SCHEMA kagimo; CREATE ROLE kagimo_runtime NOLOGIN NOBYPASSRLS; CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN; GRANT USAGE ON SCHEMA kagimo TO kagimo_runtime; SET search_path=kagimo,public;`);
  const before=(await db.query("SELECT relacl FROM pg_class WHERE oid='public.products'::regclass")).rows;
  await db.exec(await readFile('db/011-upmo-identity.sql','utf8'));
  await db.exec(await readFile('infra/supabase/upmo-runtime.sql','utf8'));
  const protections=(await db.query<{relrowsecurity:boolean;relforcerowsecurity:boolean}>("SELECT relrowsecurity,relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='kagimo' AND c.relkind='r'")).rows;
  assert.equal(protections.length,3);assert.ok(protections.every(row=>row.relrowsecurity&&row.relforcerowsecurity));
  assert.deepEqual((await db.query("SELECT relacl FROM pg_class WHERE oid='public.products'::regclass")).rows,before);
  await db.exec('SET ROLE kagimo_runtime');assert.deepEqual((await db.query('SELECT * FROM kagimo.upmo_oidc_grants')).rows,[]);
  await db.exec('RESET ROLE');
  for(const role of ['anon','authenticated','service_role']){
   await db.exec(`SET ROLE ${role}`);await assert.rejects(db.query('SELECT * FROM kagimo.upmo_oidc_grants'));await db.exec('RESET ROLE');
  }
 }finally{await db.close();}
});
