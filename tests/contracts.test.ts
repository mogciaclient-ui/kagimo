import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {readFile} from 'node:fs/promises';
import {validateLimits} from '../src/lib/contracts';
test('contract database rejects duplicate current contracts, unknown limit keys, cross-product plans and history deletion',async()=>{
 const db=new PGlite({extensions:{pgcrypto}});
 try{
  await db.exec(await readFile('db/001-init.sql','utf8'));await db.exec(await readFile('db/002-contracts.sql','utf8'));
  const org=(await db.query<{id:string}>("INSERT INTO organizations(name) VALUES('契約テスト') RETURNING id")).rows[0].id;
  const subscription=(await db.query<{id:string}>("INSERT INTO subscriptions(organization_id,product_id,starts_on) VALUES($1,'signal','2026-01-01') RETURNING id",[org])).rows[0].id;
  await assert.rejects(db.query("INSERT INTO subscriptions(organization_id,product_id,starts_on) VALUES($1,'signal','2026-01-01')",[org]),/duplicate key/);
  await assert.rejects(db.query('INSERT INTO entitlements(subscription_id,product_id,key,"limit") VALUES($1,\'signal\',\'unknown\',1)',[subscription]),/foreign key/);
  await assert.rejects(db.query('DELETE FROM subscriptions WHERE id=$1',[subscription]),/never deleted/);
  await db.exec("INSERT INTO products(id,name,client_id) VALUES('roomly','Roomly','roomly')");
  const plan=(await db.query<{id:string}>("INSERT INTO plans(product_id,name) VALUES('roomly','仮プラン') RETURNING id")).rows[0].id;
  await assert.rejects(db.query('UPDATE subscriptions SET plan_id=$2 WHERE id=$1',[subscription,plan]),/foreign key/);
  await db.query("UPDATE subscriptions SET status='ended' WHERE id=$1",[subscription]);
  await db.query("INSERT INTO subscriptions(organization_id,product_id,starts_on) VALUES($1,'signal','2026-01-01')",[org]);
 }finally{await db.close();}
});
test('limits accept only registered keys and safe nonnegative integers or unlimited',()=>{
 assert.deepEqual(validateLimits({sns_accounts:null},['sns_accounts']),{sns_accounts:null});
 for(const value of [{sns_accounts:-1},{sns_accounts:1.2},{sns_accounts:'5'},{unknown:3},{sns_accounts:1,extra:2},{}])assert.throws(()=>validateLimits(value,['sns_accounts']));
});
