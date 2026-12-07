import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {createPgConfig} from '@electric-sql/pglite/node-postgres';
import {Pool} from 'pg';
import {createCustomerCompany} from '../src/lib/company-onboarding';
import {inviteCustomer,configureCustomerSignal,customerAccounts} from '../src/lib/customer-onboarding';
import type {CustomerIdentityChange} from '../src/lib/signal-identity-client';
test('company creation defers the invitation and provisions the same administrator email and identity',async()=>{
 const db=new PGlite('memory://',{extensions:{pgcrypto}}),pool=new Pool({...createPgConfig(db),max:1});const globalDb=globalThis as unknown as {kagimoPool?:Promise<Pool>};globalDb.kagimoPool=Promise.resolve(pool);
 const savedWorkspaceFlag=process.env.SIGNAL_WORKSPACE_MANAGEMENT_ENABLED;delete process.env.SIGNAL_WORKSPACE_MANAGEMENT_ENABLED;
 try{
  for(const f of ['001-init','002-contracts','003-contracts-step2','004-staff-auth-time','005-operations','006-staff-onboarding'])await db.exec(await readFile(`db/${f}.sql`,'utf8'));
  const owner=(await db.query<{id:string}>("INSERT INTO users(name,email) VALUES('Owner','owner@example.invalid') RETURNING id")).rows[0].id;
  await db.query("INSERT INTO staff(user_id,role) VALUES($1,'owner')",[owner]);
  const actor={user_id:owner,role:'owner',products:[],auth_at:new Date()};
  const emails:string[]=[];const send=async(email:string)=>{emails.push(email);};
  const created=await createCustomerCompany(actor,{name:'Customer company',adminName:'First administrator',adminEmail:' SAME@EXAMPLE.INVALID ',productId:'signal'},send);
  assert.equal(created.invitationDeferred,true);assert.deepEqual(emails,[]);
  const accounts=await customerAccounts(actor,created.organization.id);assert.equal(accounts.length,1);assert.equal(accounts[0].email,'same@example.invalid');assert.equal(accounts[0].role,'owner');assert.equal(accounts[0].registered,false);
  const originalId=accounts[0].id;
  assert.equal((await db.query<{n:number}>('SELECT count(*)::int AS n FROM invitations WHERE email=$1',['same@example.invalid'])).rows[0].n,0);
  let changes:CustomerIdentityChange[]=[];
  const configure:typeof configureCustomerSignal=async(a,c)=>configureCustomerSignal(a,c,async(_a,_t,change)=>{changes.push(change);return {subject:change.subject,signalSubject:'kagimo_customer_'+change.subject,enabled:change.enabled};});
  const issued=await inviteCustomer(actor,{organizationId:created.organization.id,name:'Attempted name change',email:'same@example.invalid',role:'viewer'},{send,configure});
  assert.equal(issued.userId,originalId);assert.equal(issued.mailSent,true);assert.equal(issued.registered,false);assert.deepEqual(emails,['same@example.invalid']);
  assert.equal(changes[0].role,'owner');assert.equal(changes[0].name,'First administrator');
  const invitation=(await db.query<{reset_user_id:string;roles:unknown;is_admin:boolean}>('SELECT reset_user_id,roles,is_admin FROM invitations WHERE email=$1',['same@example.invalid'])).rows[0];
  assert.equal(invitation.reset_user_id,originalId);assert.deepEqual(invitation.roles,{signal:'owner'});assert.equal(invitation.is_admin,true);
  assert.equal((await db.query<{n:number}>('SELECT count(*)::int AS n FROM users WHERE email=$1',['same@example.invalid'])).rows[0].n,1);
  await assert.rejects(()=>createCustomerCompany(actor,{name:'Other company',adminName:'Different',adminEmail:'same@example.invalid',productId:'signal'},send));
  // Existing registered company administrators keep their key, name and role and receive no registration mail.
  const legacyOrg=(await db.query<{id:string}>("INSERT INTO organizations(name) VALUES('Legacy') RETURNING id")).rows[0].id;
  const legacy=(await db.query<{id:string}>("INSERT INTO users(name,email) VALUES('Legacy admin','legacy@example.invalid') RETURNING id")).rows[0].id;
  const member=(await db.query<{id:string}>('INSERT INTO memberships(organization_id,user_id,is_admin) VALUES($1,$2,true) RETURNING id',[legacyOrg,legacy])).rows[0].id;
  await db.query("INSERT INTO product_roles(membership_id,product,role) VALUES($1,'signal','owner')",[member]);
  const key=(await db.query<{id:string}>("INSERT INTO credentials(user_id,credential_id,public_key,sign_count,device_name) VALUES($1,'existing-key',$2,7,'Original phone') RETURNING id",[legacy,new Uint8Array([1,2,3])])).rows[0].id;
  const result=await inviteCustomer(actor,{organizationId:legacyOrg,name:'Must not rename',email:'legacy@example.invalid',role:'viewer'},{send,configure});
  assert.equal(result.userId,legacy);assert.equal(result.registered,true);assert.equal(result.mailSent,false);assert.equal(emails.length,1);
  const kept=(await db.query<{id:string;sign_count:number;revoked_at:unknown}>('SELECT id,sign_count,revoked_at FROM credentials WHERE user_id=$1',[legacy])).rows[0];assert.equal(kept.id,key);assert.equal(Number(kept.sign_count),7);assert.equal(kept.revoked_at,null);
  // An unused old company invitation also becomes the same stable Signal identity.
  const pendingOrg=(await db.query<{id:string}>("INSERT INTO organizations(name) VALUES('Pending legacy') RETURNING id")).rows[0].id;
  const oldInvite=(await db.query<{id:string}>("INSERT INTO invitations(organization_id,name,email,is_admin,roles,token_hash) VALUES($1,'Pending administrator','pending@example.invalid',true,'{\"signal\":\"owner\"}','old-invite-hash') RETURNING id",[pendingOrg])).rows[0].id;
  const pending=await inviteCustomer(actor,{organizationId:pendingOrg,name:'Pending administrator',email:'pending@example.invalid',role:'viewer'},{send,configure});
  assert.equal(pending.mailSent,true);assert.equal(changes.at(-1)?.role,'owner');
  assert.ok((await db.query<{revoked_at:unknown}>('SELECT revoked_at FROM invitations WHERE id=$1',[oldInvite])).rows[0].revoked_at);
  assert.equal((await db.query<{n:number}>("SELECT count(*)::int AS n FROM invitations WHERE email='pending@example.invalid' AND revoked_at IS NULL")).rows[0].n,1);
  await assert.rejects(()=>inviteCustomer(actor,{organizationId:pendingOrg,name:'Legacy admin',email:'legacy@example.invalid',role:'owner'},{send,configure}));
  await assert.rejects(()=>inviteCustomer(actor,{organizationId:pendingOrg,name:'Owner',email:'owner@example.invalid',role:'owner'},{send,configure}));
  assert.equal((await db.query<{n:number}>('SELECT count(*)::int AS n FROM staff')).rows[0].n,1);
 }finally{if(savedWorkspaceFlag===undefined)delete process.env.SIGNAL_WORKSPACE_MANAGEMENT_ENABLED;else process.env.SIGNAL_WORKSPACE_MANAGEMENT_ENABLED=savedWorkspaceFlag;delete globalDb.kagimoPool;await pool.end();await db.close();}
});
