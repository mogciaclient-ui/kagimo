import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
process.env.LOCAL_DATABASE='embedded';process.env.LOCAL_DATABASE_PATH='memory://';process.env.SIGNAL_CLIENT_ID='signal';process.env.SIGNAL_REDIRECT_URI='http://localhost:44000/api/kagimo/callback';
test('Signal company choice is bound to its verified user/session; grants never fall back to another company',async()=>{
 const {query,closeDatabase}=await import('../src/lib/db');
 const {hash}=await import('../src/lib/core');
 const {saveSignalCompany,selectedSignalCompany,bindSignalCompanyGrant,signalGrantClaims}=await import('../src/lib/signal-company');
 try{
  for(const file of ['001-init','002-contracts','003-contracts-step2','004-staff-auth-time','005-operations','006-staff-onboarding'])await query(await readFile(`db/${file}.sql`,'utf8'));
  const user=(await query("INSERT INTO users(name,email) VALUES('Person','choice@example.invalid') RETURNING id")).rows[0].id;
  const credential=(await query("INSERT INTO credentials(user_id,credential_id,public_key,sign_count,device_name) VALUES($1,'choice-fixture',$2,0,'fixture') RETURNING id",[user,new Uint8Array([1])])).rows[0].id;
  const session=(await query("INSERT INTO sessions(token_hash,user_id,credential_id,device_name,kind,expires_at) VALUES($1,$2,$3,'fixture','pc',now()+interval '1 hour') RETURNING id",[hash('verified-browser'),user,credential])).rows[0].id;
  const orgs:{id:string;name:string;role:'owner'}[]=[];
  for(const name of ['A社','B社']){const org=(await query('INSERT INTO organizations(name) VALUES($1) RETURNING id',[name])).rows[0].id;const m=(await query('INSERT INTO memberships(organization_id,user_id) VALUES($1,$2) RETURNING id',[org,user])).rows[0].id;await query("INSERT INTO product_roles(membership_id,product,role) VALUES($1,'signal','owner')",[m]);await query("INSERT INTO subscriptions(organization_id,product_id,starts_on) VALUES($1,'signal','2020-01-01')",[org]);orgs.push({id:org,name,role:'owner' as const});}
  await query("INSERT INTO oidc_store(model,id,payload,expires_at) VALUES('Interaction','interaction',$1,now()+interval '10 minutes')",[JSON.stringify({params:{client_id:'signal',redirect_uri:process.env.SIGNAL_REDIRECT_URI}})]);
  assert.equal(await selectedSignalCompany('interaction',user,session,orgs),null);
  await assert.rejects(()=>saveSignalCompany('interaction','wrong-browser',orgs[0].id));
  await assert.rejects(()=>saveSignalCompany('wrong-interaction','verified-browser',orgs[0].id));
  await assert.rejects(()=>saveSignalCompany('interaction','verified-browser','unassigned-company'));
  assert.deepEqual(await saveSignalCompany('interaction','verified-browser',orgs[0].id),{redirect:'/interaction/interaction/finish'});
  assert.equal((await selectedSignalCompany('interaction',user,session,orgs))?.id,orgs[0].id);
  await assert.rejects(()=>selectedSignalCompany('interaction',user,'other-session',orgs));
  await assert.rejects(()=>selectedSignalCompany('interaction','other-user',session,orgs));
  await assert.rejects(()=>selectedSignalCompany('interaction',user,session,[orgs[1]]));
  await bindSignalCompanyGrant('grant-A',user,orgs[0].id);await bindSignalCompanyGrant('grant-B',user,orgs[1].id);
  assert.deepEqual((await signalGrantClaims(user,'grant-A'))?.organizations.map(o=>o.name),['A社']);
  assert.deepEqual((await signalGrantClaims(user,'grant-B'))?.organizations.map(o=>o.name),['B社']);
  assert.equal(await signalGrantClaims('other-user','grant-A'),null);assert.equal(await signalGrantClaims(user,'legacy-unbound-grant'),null);
  await query("UPDATE memberships SET status='suspended' WHERE user_id=$1 AND organization_id=$2",[user,orgs[0].id]);
  assert.equal(await signalGrantClaims(user,'grant-A'),null);
  assert.deepEqual((await signalGrantClaims(user,'grant-B'))?.organizations.map(o=>o.name),['B社']);
 }finally{await closeDatabase();}
});
