import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {recordLoginQrReuseReport} from '../src/lib/qr-reuse-report';
test('used QR reports get only an unambiguous company for the stored product, preserving personal and other-company isolation',async()=>{
 const db=new PGlite('memory://',{extensions:{pgcrypto}});
 try{
  await db.exec(await readFile('db/001-init.sql','utf8'));
  await db.exec("INSERT INTO products(id,name,client_id) VALUES('other','Other','other')");
  const user=(await db.query<{id:string}>("INSERT INTO users(name,email) VALUES('report user','report@example.invalid') RETURNING id")).rows[0].id;
  const memberships:{id:string;org:string}[]=[];
  for(const name of ['A','B']){
   const org=(await db.query<{id:string}>('INSERT INTO organizations(name) VALUES($1) RETURNING id',[name])).rows[0].id;
   const member=(await db.query<{id:string}>('INSERT INTO memberships(user_id,organization_id) VALUES($1,$2) RETURNING id',[user,org])).rows[0].id;
   memberships.push({id:member,org});
  }
  await db.query("INSERT INTO product_roles(membership_id,product,role) VALUES($1,'signal','viewer'),($2,'other','owner')",memberships.map(m=>m.id));
  const request=(await db.query<{id:string}>("INSERT INTO login_requests(product_id,qr_secret_hash,browser_secret_hash,number,candidates,status,user_id) VALUES('signal','qr','browser',42,'[12,42,65]','completed',$1) RETURNING id",[user])).rows[0].id;
  async function report(){await recordLoginQrReuseReport(request,'127.0.0.1','test',db as any);return (await db.query<{organization_id:string|null}>("SELECT organization_id FROM audit_logs ORDER BY id DESC LIMIT 1")).rows[0].organization_id;}
  assert.equal(await report(),memberships[0].org,'unrelated product membership does not hide the correct company');
  assert.equal((await db.query('SELECT 1 FROM audit_logs WHERE organization_id=$1',[memberships[1].org])).rows.length,0,'other company cannot see this report');
  await db.query("INSERT INTO product_roles(membership_id,product,role) VALUES($1,'signal','viewer')",[memberships[1].id]);
  assert.equal(await report(),null,'multiple eligible companies must not be guessed or broadcast to');
  await db.query("UPDATE memberships SET status='suspended' WHERE id=$1",[memberships[1].id]);assert.equal(await report(),memberships[0].org);
  await db.query("UPDATE organizations SET status='suspended' WHERE id=$1",[memberships[0].org]);assert.equal(await report(),null);
  await db.query("UPDATE login_requests SET status='pending' WHERE id=$1",[request]);await assert.rejects(report());
 }finally{await db.close();}
});
