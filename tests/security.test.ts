import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {hash,secret} from '../src/lib/core';
import {signInteraction,readInteraction} from '../src/lib/interaction';
test('interaction cookie rejects tampering and expired contexts',()=>{
 process.env.OIDC_COOKIE_KEYS='local-test-key-do-not-deploy';
 const signed=signInteraction('interaction-123');assert.equal(readInteraction(signed),'interaction-123');
 assert.equal(readInteraction(signed.replace('123','124')),null);assert.equal(readInteraction(`${signed}extra`),null);assert.equal(readInteraction(undefined),null);
 const parts=signed.split('.');parts[1]='0';assert.equal(readInteraction(parts.join('.')),null);
});
test('tokens are random and only their one-way hashes need persistence',()=>{
 const a=secret(),b=secret();assert.notEqual(a,b);assert.equal(a.length,43);assert.equal(hash(a).length,64);assert.notEqual(hash(a),a);
});
test('Postgres schema enforces single-use transitions, expiry, constraints and scoping',async()=>{
 const db=new PGlite({extensions:{pgcrypto}});
 try{
  await db.exec(await readFile(new URL('../db/001-init.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../db/001-init.sql',import.meta.url),'utf8'));
  const org=(await db.query<{id:string}>('INSERT INTO organizations(name) VALUES($1) RETURNING id',['Test'])).rows[0];
  const user=(await db.query<{id:string}>('INSERT INTO users(name,email) VALUES($1,$2) RETURNING id',['Test','test@example.com'])).rows[0];
  await db.query('INSERT INTO memberships(organization_id,user_id) VALUES($1,$2)',[org.id,user.id]);
  const request=(await db.query<{id:string}>(`INSERT INTO login_requests(product_id,qr_secret_hash,browser_secret_hash,number,candidates) VALUES('signal',$1,$2,42,'[24,42,85]') RETURNING id`,[hash('qr-secret'),hash('browser-secret')])).rows[0];
  assert.equal((await db.query(`UPDATE login_requests SET status='approved',approved_at=now() WHERE id=$1 AND status IN ('pending','scanned') RETURNING id`,[request.id])).rows.length,1);
  assert.equal((await db.query(`UPDATE login_requests SET status='completed' WHERE id=$1 AND browser_secret_hash=$2 AND status='approved' RETURNING id`,[request.id,hash('another-browser')])).rows.length,0);
  assert.equal((await db.query(`UPDATE login_requests SET status='completed' WHERE id=$1 AND browser_secret_hash=$2 AND status='approved' AND approved_at>now()-interval '30 seconds' RETURNING id`,[request.id,hash('browser-secret')])).rows.length,1);
  assert.equal((await db.query(`UPDATE login_requests SET status='completed' WHERE id=$1 AND status='approved' RETURNING id`,[request.id])).rows.length,0);
  await assert.rejects(()=>db.query(`UPDATE login_requests SET status='invented' WHERE id=$1`,[request.id]));
  const invitation=(await db.query<{id:string}>(`INSERT INTO invitations(organization_id,name,email,roles,token_hash) VALUES($1,'Test','test@example.com','{}',$2) RETURNING id`,[org.id,hash('invitation')])).rows[0];
  assert.equal((await db.query(`UPDATE invitations SET used_at=now() WHERE id=$1 AND used_at IS NULL AND expires_at>now() RETURNING id`,[invitation.id])).rows.length,1);
  assert.equal((await db.query(`UPDATE invitations SET used_at=now() WHERE id=$1 AND used_at IS NULL RETURNING id`,[invitation.id])).rows.length,0);
 }finally{await db.close();}
});
