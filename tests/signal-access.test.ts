import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {Pool} from 'pg';
import {createPgConfig} from '@electric-sql/pglite/node-postgres';
import {signalAccess} from '../src/lib/signal-access';
test('only the active platform owner gets contracted company scopes without any client memberships or invitations',async()=>{
 const db=new PGlite('memory://',{extensions:{pgcrypto}}),pool=new Pool({...createPgConfig(db),max:1});
 try{
  for(const f of ['001-init','002-contracts','003-contracts-step2','004-staff-auth-time','005-operations','006-staff-onboarding'])await db.exec(await readFile(`db/${f}.sql`,'utf8'));
  const owner=(await db.query<{id:string}>("INSERT INTO users(name,email) VALUES('Owner','owner@example.invalid') RETURNING id")).rows[0].id;
  const customer=(await db.query<{id:string}>("INSERT INTO users(name,email) VALUES('Client','client@example.invalid') RETURNING id")).rows[0].id;
  await db.query("INSERT INTO staff(user_id,role) VALUES($1,'owner')",[owner]);
  const companies:string[]=[];
  for(const name of ['A','B','Suspended']){
   const id=(await db.query<{id:string}>('INSERT INTO organizations(name) VALUES($1) RETURNING id',[name])).rows[0].id;companies.push(id);
   await db.query("INSERT INTO organization_contract_integrations(organization_id,product_id) VALUES($1,'signal')",[id]);
   await db.query("INSERT INTO subscriptions(organization_id,product_id,starts_on) VALUES($1,'signal','2020-01-01')",[id]);
  }
  await db.query("UPDATE organizations SET status='suspended' WHERE id=$1",[companies[2]]);
  for(const user of [owner,customer])await db.query("INSERT INTO signal_login_access(user_id,organization_id,enabled,sync_status) VALUES($1,$2,true,'ready')",[user,companies[0]]);
  const env={NODE_ENV:'production' as const,SIGNAL_OPERATOR_ACCESS_ENABLED:'1'};
  const access=await signalAccess(owner,pool,env);assert.ok(access?.operator);assert.deepEqual(access.organizations.map(o=>o.id),companies.slice(0,2));assert.ok(access.organizations.every(o=>o.role==='owner'&&o.access==='operator'));
  assert.equal(await signalAccess(owner,pool,{...env,SIGNAL_OPERATOR_ACCESS_ENABLED:'0'}),null);
  assert.equal(await signalAccess(customer,pool,env),null);
  assert.equal((await db.query<{n:number}>('SELECT count(*)::int AS n FROM memberships')).rows[0].n,0);
  assert.equal((await db.query<{n:number}>('SELECT count(*)::int AS n FROM invitations')).rows[0].n,0);
  const m=(await db.query<{id:string}>('INSERT INTO memberships(organization_id,user_id) VALUES($1,$2) RETURNING id',[companies[0],customer])).rows[0].id;
  await db.query("INSERT INTO product_roles(membership_id,product,role) VALUES($1,'signal','viewer')",[m]);
  const client=await signalAccess(customer,pool,env);assert.equal(client?.operator,false);assert.deepEqual(client?.organizations,[{id:companies[0],name:'A',role:'viewer'}]);
  await db.query("UPDATE staff SET role='manager' WHERE user_id=$1",[owner]);assert.equal(await signalAccess(owner,pool,env),null);
  await db.query("UPDATE staff SET role='owner',status='suspended' WHERE user_id=$1",[owner]);assert.equal(await signalAccess(owner,pool,env),null);
  await db.query("UPDATE staff SET status='active' WHERE user_id=$1",[owner]);await db.query("UPDATE subscriptions SET status='suspended' WHERE organization_id=$1",[companies[1]]);
  assert.deepEqual((await signalAccess(owner,pool,env))?.organizations.map(o=>o.id),[companies[0]]);
  await db.query('UPDATE signal_login_access SET enabled=false WHERE user_id=$1',[owner]);assert.equal(await signalAccess(owner,pool,env),null);
 }finally{await pool.end();await db.close();}
});
