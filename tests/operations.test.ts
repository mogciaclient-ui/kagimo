import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {createPgConfig} from '@electric-sql/pglite/node-postgres';
import {Pool} from 'pg';
import {requireOperationsSecret} from '../src/lib/operations';
import {deliverQueuedMail,checkMailDelivery,sendOutbound} from '../src/lib/mail-delivery';
import {runMaintenance} from '../src/lib/maintenance';
test('scheduled operations require a dedicated server secret',()=>{
 const key='a'.repeat(64);assert.throws(()=>requireOperationsSecret(null,key));assert.throws(()=>requireOperationsSecret('Bearer wrong',key));assert.throws(()=>requireOperationsSecret(`Bearer ${key}`,'short'));assert.doesNotThrow(()=>requireOperationsSecret(`Bearer ${key}`,key));
});
test('mail acceptance is distinct from delivery; retry identifiers stay fixed and permanent failures are recorded',async()=>{
 const db=new PGlite('memory://',{extensions:{pgcrypto}});
 try{
  for(const f of ['001-init','002-contracts','003-contracts-step2','004-staff-auth-time','005-operations'])await db.exec(await readFile(`db/${f}.sql`,'utf8'));
  const mail=(await db.query<any>("INSERT INTO mail_outbox(recipient,subject,html) VALUES('test@example.invalid','test','<p>test</p>') RETURNING *")).rows[0];
  assert.equal(await deliverQueuedMail(db as never,mail,async()=>{throw Error('secret provider body');}),false);
  let state=(await db.query<any>('SELECT * FROM mail_outbox WHERE id=$1',[mail.id])).rows[0];assert.equal(state.last_error_code,'delivery_failed');assert.equal(state.delivery_status,'pending');
  assert.equal(await deliverQueuedMail(db as never,mail,async m=>{assert.equal(m.id,mail.id);return 'provider-123';}),true);
  state=(await db.query<any>('SELECT * FROM mail_outbox WHERE id=$1',[mail.id])).rows[0];assert.equal(state.delivery_status,'accepted');assert.equal(state.delivered_at,null);
  const saved=process.env.RESEND_API_KEY;process.env.RESEND_API_KEY='re_fixture';
  try{await checkMailDelivery(db as never,mail.id,'provider-123',(async()=>Response.json({last_event:'delivered',html:'must not be stored'})) as typeof fetch);
   state=(await db.query<any>('SELECT * FROM mail_outbox WHERE id=$1',[mail.id])).rows[0];assert.equal(state.delivery_status,'delivered');assert.ok(state.delivered_at);
   await sendOutbound(mail,(async(_url,init)=>{assert.equal((init?.headers as Record<string,string>)['Idempotency-Key'],mail.id);assert.equal(init?.redirect,'error');return Response.json({id:'provider-123'});}) as typeof fetch);
  }finally{if(saved===undefined)delete process.env.RESEND_API_KEY;else process.env.RESEND_API_KEY=saved;}
 }finally{await db.close();}
});
test('maintenance clears expired challenges, records heartbeat and does not resend accepted mail',async()=>{
 const db=new PGlite('memory://',{extensions:{pgcrypto}}),pool=new Pool({...createPgConfig(db),max:1});const old=process.env.LOCAL_DATABASE;process.env.LOCAL_DATABASE='embedded';
 try{
  for(const f of ['001-init','002-contracts','003-contracts-step2','004-staff-auth-time','005-operations'])await db.exec(await readFile(`db/${f}.sql`,'utf8'));
  await db.exec("INSERT INTO webauthn_challenges(browser_hash,challenge,purpose,context,expires_at) VALUES('fixture','fixture','fixture','{}',now()-interval '1 minute');INSERT INTO mail_outbox(recipient,subject,html) VALUES('test@example.invalid','test','test')");
  let sends=0;const send=async()=>{sends++;return 'provider-fixture';};const check=async()=>{};
  assert.equal((await runMaintenance(pool,send,check)).mailSent,1);await runMaintenance(pool,send,check);assert.equal(sends,1);
  assert.equal((await db.query<any>('SELECT count(*)::int AS count FROM webauthn_challenges')).rows[0].count,0);
  const job=(await db.query<any>("SELECT * FROM maintenance_state WHERE job='maintenance'")).rows[0];assert.ok(job.last_success_at);assert.equal(job.consecutive_failures,0);
 }finally{await pool.end();await db.close();if(old===undefined)delete process.env.LOCAL_DATABASE;else process.env.LOCAL_DATABASE=old;}
});
