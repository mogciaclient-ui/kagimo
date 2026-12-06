import {test} from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {spawn} from 'node:child_process';
const rootURL=process.env.INFRA_TEST_DATABASE_URL;
function script(name:string,env:NodeJS.ProcessEnv){return new Promise<string>((resolve,reject)=>{
 const child=spawn(process.execPath,['--import','tsx',`scripts/${name}.ts`],{env,stdio:['ignore','pipe','pipe']});
 let output='';child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',()=>{});
 child.on('error',reject);child.on('close',code=>code===0?resolve(output):reject(new Error(`${name} failed (${code}); output suppressed to protect credentials`)));
});}
test('PostgreSQL production grants and cross-process maintenance lock', {skip:!rootURL,timeout:30_000},async()=>{
 const base=new URL(rootURL!);assert.equal(base.hostname,'127.0.0.1');assert.ok(['45432','45433'].includes(base.port));assert.equal(base.username,'postgres');
 const root=new pg.Pool({connectionString:rootURL});
 const found=await root.query("SELECT 1 FROM pg_database WHERE datname='kagimo'");if(!found.rowCount)await root.query('CREATE DATABASE kagimo');
 base.pathname='/kagimo';const ownerURL=base.toString();base.username='kagimo_runtime';base.password='fixture-only';const runtimeURL=base.toString();
 const env={...process.env,NODE_ENV:'production' as const,DATABASE_URL:ownerURL,RUNTIME_DATABASE_URL:runtimeURL,LOCAL_DATABASE:'',RESEND_API_KEY:''};
 let owner:pg.Pool|undefined,runtime:pg.Pool|undefined;
 try{
  await script('migrate-production',env);await script('migrate-production',env);
  owner=new pg.Pool({connectionString:ownerURL});runtime=new pg.Pool({connectionString:runtimeURL});
  await assert.rejects(runtime.query('CREATE TABLE forbidden_ddl(id int)'),{code:'42501'});
  await assert.rejects(runtime.query('CREATE ROLE forbidden_role'),{code:'42501'});
  await runtime.query(`INSERT INTO rate_limits(key,reset_at) VALUES('expired-test',now()-interval '1 minute'),('future-test',now()+interval '1 hour') ON CONFLICT(key) DO UPDATE SET reset_at=EXCLUDED.reset_at`);
  const lock=await owner.connect();try{
   await lock.query('SELECT pg_advisory_lock(487001,1)');
   assert.match(await script('maintenance',{...env,DATABASE_URL:runtimeURL}),/already running; skipped/);
   assert.equal((await runtime.query("SELECT 1 FROM rate_limits WHERE key='expired-test'")).rowCount,1);
  }finally{await lock.query('SELECT pg_advisory_unlock(487001,1)');lock.release();}
  assert.match(await script('maintenance',{...env,DATABASE_URL:runtimeURL}),/Maintenance complete/);
  assert.equal((await runtime.query("SELECT 1 FROM rate_limits WHERE key='expired-test'")).rowCount,0);
  assert.equal((await runtime.query("SELECT 1 FROM rate_limits WHERE key='future-test'")).rowCount,1);
  const organization=(await owner.query("INSERT INTO organizations(name,contracts_managed) VALUES('契約実テスト',true) RETURNING id")).rows[0].id;
  const user=(await owner.query("INSERT INTO users(name,email) VALUES('契約利用者',$1) RETURNING id",[`contract-${organization}@example.com`])).rows[0].id;
  const membership=(await owner.query('INSERT INTO memberships(organization_id,user_id) VALUES($1,$2) RETURNING id',[organization,user])).rows[0].id;
  await owner.query("INSERT INTO product_roles(membership_id,product,role) VALUES($1,'signal','viewer')",[membership]);
  const oldDatabase=process.env.DATABASE_URL;process.env.DATABASE_URL=runtimeURL;
  const {contractAllowed}=await import('../src/lib/contracts');const {closeDatabase}=await import('../src/lib/db');
  try{
   assert.equal((await runtime.query("SELECT DATE '2026-01-01' AS day")).rows[0].day,'2026-01-01');
   assert.equal(await contractAllowed(user,'signal'),false);
   const contract=(await owner.query("INSERT INTO subscriptions(organization_id,product_id,starts_on) VALUES($1,'signal',(now() AT TIME ZONE 'Asia/Tokyo')::date) RETURNING id",[organization])).rows[0].id;
   assert.equal(await contractAllowed(user,'signal'),true);
   await owner.query("UPDATE subscriptions SET status='suspended' WHERE id=$1",[contract]);assert.equal(await contractAllowed(user,'signal'),false);
   await owner.query("UPDATE subscriptions SET status='active',starts_on=(now() AT TIME ZONE 'Asia/Tokyo')::date+1 WHERE id=$1",[contract]);assert.equal(await contractAllowed(user,'signal'),false);
   await owner.query("UPDATE subscriptions SET starts_on=(now() AT TIME ZONE 'Asia/Tokyo')::date-2,ends_on=(now() AT TIME ZONE 'Asia/Tokyo')::date-1 WHERE id=$1",[contract]);assert.equal(await contractAllowed(user,'signal'),false);
   const {enqueueContractWebhook}=await import('../src/lib/contract-webhooks');const {dispatchWebhooks}=await import('../src/lib/webhook-delivery');
   await owner.query("INSERT INTO product_webhooks(product_id,url,secret_env) VALUES('signal','https://example.com/webhook','WEBHOOK_SECRET_CONCURRENCY') ON CONFLICT(product_id) DO UPDATE SET secret_env=EXCLUDED.secret_env");
   const a=await runtime.connect(),b=await runtime.connect();const row=(await owner.query('SELECT * FROM subscriptions WHERE id=$1',[contract])).rows[0];await enqueueContractWebhook(a,row);
   process.env.WEBHOOK_SECRET_CONCURRENCY='t'.repeat(64);let sent=0,unblock!:()=>void,started!:()=>void;
   const blocked=new Promise<void>(resolve=>{unblock=()=>resolve();}),entered=new Promise<void>(resolve=>{started=()=>resolve();});
   const first=dispatchWebhooks(a,contract,async()=>{sent++;started();await blocked;});
   try{await Promise.race([entered,first.then(()=>{throw new Error('Expected a queued delivery');})]);await dispatchWebhooks(b,contract,async()=>{sent++;});assert.equal(sent,1);unblock();await first;assert.equal((await owner.query('SELECT delivered_at FROM webhook_outbox WHERE subscription_id=$1',[contract])).rows[0].delivered_at!==null,true);}
   finally{unblock();await first.catch(()=>{});a.release();b.release();delete process.env.WEBHOOK_SECRET_CONCURRENCY;}

  }finally{await closeDatabase();if(oldDatabase===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=oldDatabase;}

 }finally{await runtime?.end();await owner?.end();await root.end();}
});
