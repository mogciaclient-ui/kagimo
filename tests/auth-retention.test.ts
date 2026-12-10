import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {publicationEpoch} from '../src/lib/contract-publication';

test('retention removes expired authentication data, preserves active identities and cannot revive publication permission',async()=>{
 const db=new PGlite('memory://',{extensions:{pgcrypto}});
 try{
  await db.exec('CREATE SCHEMA kagimo; SET search_path=kagimo,public; CREATE ROLE anon;');
  for(const name of ['001-init','002-contracts','003-contracts-step2','004-staff-auth-time','005-operations','006-staff-onboarding','007-social-account-limits','008-milqa-identity','009-milqa-session-window'])await db.exec(await readFile(`db/${name}.sql`,'utf8'));
  const org=(await db.query<{id:string}>("INSERT INTO organizations(name) VALUES('retention fixture') RETURNING id")).rows[0].id;
  const user=(await db.query<{id:string}>("INSERT INTO users(name,email) VALUES('fixture','retention@example.invalid') RETURNING id")).rows[0].id;
  const key=(await db.query<{id:string}>("INSERT INTO credentials(user_id,credential_id,public_key,sign_count,device_name) VALUES($1,'fixture-key',$2,0,'fixture') RETURNING id",[user,new Uint8Array([1])])).rows[0].id;
  await db.exec("INSERT INTO products(id,name,client_id) VALUES('milqa','milqa','milqa')");
  const session=(await db.query<{id:string}>("INSERT INTO sessions(token_hash,user_id,credential_id,kind,device_name,expires_at) VALUES('active-session',$1,$2,'pc','fixture',now()+interval '1 hour') RETURNING id",[user,key])).rows[0].id;
  const expired=(await db.query<{id:string}>("INSERT INTO sessions(token_hash,user_id,credential_id,kind,device_name,expires_at) VALUES('expired-session',$1,$2,'pc','fixture',now()-interval '1 minute') RETURNING id",[user,key])).rows[0].id;
  await db.query("INSERT INTO milqa_session_proofs(session_id,interaction_uid,verified_at) VALUES($1,'active',now()),($2,'expired',now()-interval '2 hours')",[session,expired]);
  await db.query("INSERT INTO milqa_oidc_grants(grant_id,session_id,verified_at,last_seen_at) VALUES('milqa-active',$1,now(),now()),('milqa-idle',$1,now()-interval '40 minutes',now()-interval '31 minutes'),('milqa-expired',$2,now()-interval '2 hours',now())",[session,expired]);
  await db.exec(`INSERT INTO oidc_store(model,id,payload,expires_at) VALUES
   ('Grant','signal-active','{"clientId":"signal"}',now()+interval '1 hour'),
   ('Grant','milqa-active','{"clientId":"milqa"}',now()+interval '1 hour'),
   ('Grant','milqa-idle','{"clientId":"milqa"}',now()+interval '1 hour'),
   ('AccessToken','idle-token','{"grantId":"milqa-idle"}',now()+interval '5 minutes');
   INSERT INTO login_requests(product_id,qr_secret_hash,browser_secret_hash,number,candidates,expires_at)
   VALUES('milqa','active','active',22,'[]',now()+interval '1 minute'),('milqa','expired','expired',23,'[]',now()-interval '20 minutes');
   INSERT INTO milqa_login_proofs(request_id,verified_at) SELECT id,CASE WHEN qr_secret_hash='active' THEN now() ELSE now()-interval '20 minutes' END FROM login_requests;
   INSERT INTO mail_outbox(recipient,subject,html,created_at) VALUES('old@example.invalid','old','old secret',now()-interval '8 days'),('recent@example.invalid','recent','recent',now());
   INSERT INTO audit_logs(action,target,created_at) VALUES('login.direct','old personal data',now()-interval '35 days'),('login.direct','recent',now());`);
  await db.query(`INSERT INTO audit_logs(organization_id,product_id,user_id,action,target,ip,user_agent,before_value,after_value,created_at)
   VALUES($1,'signal',$2,'staff.subscription_state','private target','private IP','private agent',NULL,'{"status":"suspended"}',now()-interval '35 days'),
    ($1,'signal',$2,'staff.subscription_updated','old nonbreaking',NULL,NULL,'{"status":"active","starts_on":"2020-01-01"}','{"status":"active","starts_on":"2020-01-01"}',now()-interval '34 days')`,[org,user]);
  const epoch=await publicationEpoch(db as never,org,'signal');
  const accounts=await db.query('SELECT to_jsonb(u) data FROM users u');
  const credentials=await db.query('SELECT to_jsonb(c) data FROM credentials c');
  await db.exec(await readFile('db/010-auth-retention.sql','utf8'));
  await db.exec('SELECT kagimo.purge_expired_auth_data(); SELECT kagimo.purge_expired_auth_data();');
  assert.deepEqual((await db.query('SELECT to_jsonb(u) data FROM users u')).rows,accounts.rows);
  assert.deepEqual((await db.query('SELECT to_jsonb(c) data FROM credentials c')).rows,credentials.rows);
  assert.deepEqual((await db.query('SELECT token_hash FROM sessions')).rows,[{token_hash:'active-session'}]);
  assert.deepEqual((await db.query('SELECT grant_id FROM milqa_oidc_grants')).rows,[{grant_id:'milqa-active'}]);
  assert.equal((await db.query('SELECT * FROM milqa_session_proofs')).rows.length,1);
  assert.equal((await db.query('SELECT * FROM milqa_login_proofs')).rows.length,1);
  assert.equal((await db.query("SELECT * FROM oidc_store WHERE id IN ('milqa-idle','idle-token')")).rows.length,0);
  assert.equal((await db.query("SELECT * FROM oidc_store WHERE id IN ('signal-active','milqa-active')")).rows.length,2);
  assert.deepEqual((await db.query('SELECT recipient FROM mail_outbox')).rows,[{recipient:'recent@example.invalid'}]);
  assert.equal((await db.query("SELECT * FROM audit_logs WHERE target='old personal data' OR target='old nonbreaking'")).rows.length,0);
  assert.equal(await publicationEpoch(db as never,org,'signal'),epoch);
  const tombstone=(await db.query<Record<string,unknown>>('SELECT user_id,target,ip,user_agent,before_value,after_value FROM audit_logs WHERE id=$1',[epoch])).rows[0];
  assert.ok(Object.values(tombstone).every(value=>value===null));
  assert.equal((await db.query<{allowed:boolean}>("SELECT has_function_privilege('anon','kagimo.purge_expired_auth_data()','EXECUTE') allowed")).rows[0].allowed,false);
 }finally{await db.close();}
});
