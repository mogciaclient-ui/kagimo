import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {PGlite} from '@electric-sql/pglite';
import type {PoolClient} from 'pg';
import {enqueueContractWebhook,verifyWebhook,webhookSignature} from '../src/lib/contract-webhooks';
import {dispatchWebhooks,publicIPv4,webhookURL} from '../src/lib/webhook-delivery';
import {authorizeStaff,staffScope} from '../src/lib/staff-policy';
test('staff permissions separate contract management, support, roster and product scopes',()=>{
 const identity={user_id:'test',role:'manager',products:['signal'],auth_at:new Date()};
 assert.doesNotThrow(()=>authorizeStaff(identity,'contracts','signal'));
 assert.throws(()=>authorizeStaff(identity,'contracts','other'),{status:403});assert.throws(()=>authorizeStaff(identity,'staff'),{status:403});
 assert.doesNotThrow(()=>authorizeStaff({...identity,role:'support'},'invite'));assert.throws(()=>authorizeStaff({...identity,role:'support'},'contracts'),{status:403});
 assert.throws(()=>authorizeStaff({...identity,role:'viewer'},'invite'),{status:403});assert.throws(()=>staffScope({...identity,role:'owner'}),{status:403});
});
test('webhook signatures bind the raw body and reject tampering and expired timestamps',()=>{
 const key='s'.repeat(64),now=Date.now(),timestamp=String(Math.floor(now/1000)),id=crypto.randomUUID(),body='{"event":"test"}',sig=`v1=${webhookSignature(key,timestamp,id,body)}`;
 assert.doesNotThrow(()=>verifyWebhook(key,timestamp,id,body,sig,now));
 assert.throws(()=>verifyWebhook(key,timestamp,id,body+' ',sig,now));assert.throws(()=>verifyWebhook(key,timestamp,id,body,sig,now+360000));
 for(const ip of ['127.0.0.1','10.0.0.1','169.254.169.254','172.16.1.1','192.168.1.1','100.64.0.1','0.0.0.0','::1','224.1.1.1'])assert.equal(publicIPv4(ip),false);
 assert.equal(publicIPv4('8.8.8.8'),true);
 for(const url of ['http://example.com','https://127.0.0.1/test','https://localhost/test','https://user:secret@example.com/test','https://example.com/test?secret=x'])assert.throws(()=>webhookURL(url));
});
test('transactional outbox rolls back with the contract, retries failure and records delivery once',async()=>{
 const db=new PGlite({extensions:{pgcrypto}});const client={query:db.query.bind(db)} as unknown as PoolClient;
 try{
  await db.exec(await readFile('db/001-init.sql','utf8'));await db.exec(await readFile('db/002-contracts.sql','utf8'));await db.exec(await readFile('db/003-contracts-step2.sql','utf8'));
  const org=(await db.query<{id:string}>("INSERT INTO organizations(name) VALUES('Webhook試験') RETURNING id")).rows[0].id;
  await db.query("INSERT INTO product_webhooks(product_id,url,secret_env) VALUES('signal','https://example.com/webhook','WEBHOOK_SECRET_TEST')");
  const sub=(await db.query<{id:string;organization_id:string;product_id:string;revision:number}>("INSERT INTO subscriptions(organization_id,product_id,starts_on) VALUES($1,'signal','2026-01-01') RETURNING *",[org])).rows[0];
  await db.exec('BEGIN');await enqueueContractWebhook(client,sub);await db.exec('ROLLBACK');assert.equal((await db.query('SELECT * FROM webhook_outbox')).rows.length,0);
  await enqueueContractWebhook(client,sub);await enqueueContractWebhook(client,sub);assert.equal((await db.query('SELECT * FROM webhook_outbox')).rows.length,1);
  process.env.WEBHOOK_SECRET_TEST='x'.repeat(64);let count=0;
  await dispatchWebhooks(client,sub.id,async()=>{count++;throw new Error('offline');});
  let row=(await db.query<{attempts:number;delivered_at:unknown}>('SELECT * FROM webhook_outbox')).rows[0];assert.equal(row.attempts,1);assert.equal(row.delivered_at,null);
  await db.exec('UPDATE webhook_outbox SET next_attempt_at=now()');
  await dispatchWebhooks(client,sub.id,async(_url,body,headers)=>{count++;verifyWebhook(process.env.WEBHOOK_SECRET_TEST!,headers['x-kagimo-timestamp'],headers['x-kagimo-event'],body,headers['x-kagimo-signature']);});
  await dispatchWebhooks(client,sub.id,async()=>{count++;});row=(await db.query<{attempts:number;delivered_at:unknown}>('SELECT * FROM webhook_outbox')).rows[0];assert.ok(row.delivered_at);assert.equal(count,2);
 }finally{delete process.env.WEBHOOK_SECRET_TEST;await db.close();}
});
