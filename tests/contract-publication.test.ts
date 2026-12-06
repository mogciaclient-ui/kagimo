import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {readFile} from 'node:fs/promises';
import {publicationEpoch} from '../src/lib/contract-publication';
test('publication epoch persists a stop across immediate resume, replacement contracts and expired date extensions',async()=>{
 const db=new PGlite('memory://',{extensions:{pgcrypto}});
 try{
  for(const f of ['001-init','002-contracts','003-contracts-step2'])await db.exec(await readFile(`db/${f}.sql`,'utf8'));
  const organization=(await db.query<any>("INSERT INTO organizations(name) VALUES('Fixture') RETURNING id")).rows[0].id;
  const source={query:async(sql:string,values?:unknown[])=>db.query<any>(sql,values)};
  assert.equal(await publicationEpoch(source,organization,'signal'),'0');
  const add=async(before:any,after:any)=>{await db.query("INSERT INTO audit_logs(organization_id,product_id,action,before_value,after_value) VALUES($1,'signal','staff.subscription_state',$2,$3)",[organization,before===null?null:JSON.stringify(before),JSON.stringify(after)]);};
  await add({status:'active'},{status:'suspended'});const paused=await publicationEpoch(source,organization,'signal');assert.notEqual(paused,'0');
  await add({status:'suspended'},{status:'active'});const resumed=await publicationEpoch(source,organization,'signal');assert.notEqual(resumed,paused);
  await add({status:'active'},{status:'active'});assert.equal(await publicationEpoch(source,organization,'signal'),resumed);
  await add({status:'active',ends_on:'2000-01-01'},{status:'active',ends_on:null});assert.notEqual(await publicationEpoch(source,organization,'signal'),resumed);
  const expired=await publicationEpoch(source,organization,'signal');await add(null,{status:'active'});assert.notEqual(await publicationEpoch(source,organization,'signal'),expired);
 }finally{await db.close();}
});
