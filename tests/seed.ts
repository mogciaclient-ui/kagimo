import {createCustomerCompany} from '../src/lib/company-onboarding';
import {inviteCustomer,configureCustomerSignal} from '../src/lib/customer-onboarding';
import {readFile,rm,mkdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {hash} from '../src/lib/core';
import {Pool} from 'pg';
import {createPgConfig} from '@electric-sql/pglite/node-postgres';
import {recoverEmployee} from '../src/lib/staff-onboarding';
await mkdir('.local',{recursive:true});await rm('.local/e2e-db',{recursive:true,force:true});
const db=new PGlite('.local/e2e-db',{extensions:{pgcrypto}});
await db.exec(await readFile('db/001-init.sql','utf8'));
await db.exec(await readFile('db/002-contracts.sql','utf8'));
await db.exec(await readFile('db/003-contracts-step2.sql','utf8'));
await db.exec(await readFile('db/004-staff-auth-time.sql','utf8'));
await db.exec(await readFile('db/005-operations.sql','utf8'));
await db.exec(await readFile('db/006-staff-onboarding.sql','utf8'));
const {rows}=await db.query<{id:string}>('INSERT INTO organizations(name) VALUES($1) RETURNING id',['MOGCIA']);
await db.query(`INSERT INTO invitations(organization_id,name,email,roles,is_admin,token_hash) VALUES($1,'山田 太郎','taro@example.com','{"signal":"owner"}',true,$2)`,[rows[0].id,hash('e2e-invitation-only-not-for-production')]);
await db.query(`INSERT INTO invitations(organization_id,name,email,roles,token_hash) VALUES($1,'登録確認','enrollment-check@example.com','{"signal":"viewer"}',$2)`,[rows[0].id,hash('e2e-enrollment-session')]);
const mobile=(await db.query<{id:string}>(`INSERT INTO invitations(organization_id,name,email,roles,token_hash) VALUES($1,'佐藤 花子','hanako@example.com','{"signal":"viewer"}',$2) RETURNING id`,[rows[0].id,hash('e2e-mobile-invitation-only')])).rows[0];
await db.query(`INSERT INTO invitations(organization_id,name,email,roles,token_hash,expires_at) VALUES($1,'期限切れの招待','expired@example.com','{"signal":"viewer"}',$2,now()-interval '1 hour')`,[rows[0].id,hash('e2e-expired-invitation')]);
await db.query(`INSERT INTO enrollment_transfers(invitation_id,token_hash,expires_at) VALUES($1,$2,now()-interval '1 minute')`,[mobile.id,hash('e2e-expired-transfer')]);
await db.query(`INSERT INTO login_requests(id,product_id,qr_secret_hash,browser_secret_hash,number,candidates,expires_at) VALUES('11111111-2222-4333-8444-555555555555','signal',$1,$2,42,'[24,42,85]',now()-interval '1 minute')`,[hash('e2e-expired-qr'),hash('e2e-expired-browser')]);

const staffIds:Record<string,{user:string;credential:string}>={};
for(const [index,role,status] of [[1,'owner','active'],[2,'viewer','active'],[3,'viewer','suspended']] as const){
 const user=(await db.query<{id:string}>("INSERT INTO users(name,email) VALUES($1,$2) RETURNING id",[`社員${index}`,`staff${index}@example.com`])).rows[0].id;
 const credential=(await db.query<{id:string}>("INSERT INTO credentials(user_id,credential_id,public_key,sign_count,device_name) VALUES($1,$2,$3,0,'fixture') RETURNING id",[user,`staff-fixture-${index}`,new Uint8Array([1,2,3])])).rows[0].id;
 staffIds[role+index]={user,credential};
 await db.query('INSERT INTO staff(user_id,role,status) VALUES($1,$2,$3)',[user,role,status]);
 await db.query('INSERT INTO staff_sessions(user_id,credential_id,token_hash) VALUES($1,$2,$3)',[user,credential,hash(`e2e-staff-${index}`)]);
}
await db.query('INSERT INTO memberships(organization_id,user_id) VALUES($1,$2)',[rows[0].id,staffIds.viewer2.user]);
await db.query("INSERT INTO invitations(organization_id,email,name,roles,reset_user_id,token_hash) VALUES($1,'staff2@example.com','社員2','{}',$2,$3)",[rows[0].id,staffIds.viewer2.user,hash('e2e-direct-staff-registration')]);
const owner=staffIds.owner1;
for(const [token,age] of [['e2e-main-fresh','2 minutes'],['e2e-main-stale','11 minutes']])await db.query("INSERT INTO sessions(token_hash,user_id,credential_id,device_name,kind,expires_at,auth_at) VALUES($1,$2,$3,'fixture','pc',now()+interval '1 hour',now()-$4::interval)",[hash(token),owner.user,owner.credential,age]);

await db.query('INSERT INTO memberships(organization_id,user_id) VALUES($1,$2)',[rows[0].id,owner.user]);
await db.query("INSERT INTO staff_sessions(user_id,credential_id,token_hash,auth_at) VALUES($1,$2,$3,now()-interval '20 minutes')",[owner.user,owner.credential,hash('e2e-staff-stale')]);
await db.query("INSERT INTO staff_sessions(user_id,credential_id,token_hash,created_at) VALUES($1,$2,$3,now()-interval '5 hours')",[owner.user,owner.credential,hash('e2e-staff-absolute')]);
await db.query("INSERT INTO staff_sessions(user_id,credential_id,token_hash,last_seen_at) VALUES($1,$2,$3,now()-interval '31 minutes')",[owner.user,owner.credential,hash('e2e-staff-idle')]);
await db.query("INSERT INTO invitations(organization_id,email,name,roles,reset_user_id,token_hash) VALUES($1,'staff1@example.com','社員1','{}',$2,$3)",[rows[0].id,owner.user,hash('e2e-staff-registration')]);
await db.query("INSERT INTO products(id,name,client_id) VALUES('roomly','Roomly','roomly') ON CONFLICT DO NOTHING");
await db.query("INSERT INTO product_api_clients(client_id,product_id,secret_hash) VALUES('signal-contract-test','signal',$1),('roomly-contract-test','roomly',$2)",[hash('e2e-signal-client-secret'),hash('e2e-roomly-client-secret')]);
await db.query("INSERT INTO product_api_clients(client_id,product_id,secret_hash) VALUES($1,'signal',$2)",['signal-company-'+rows[0].id,hash('e2e-company-contract-secret')]);
const subscription=(await db.query<{id:string}>("INSERT INTO subscriptions(organization_id,product_id,starts_on) VALUES($1,'signal','2026-01-01') RETURNING id",[rows[0].id])).rows[0];
await db.query("INSERT INTO entitlements(subscription_id,product_id,key,\"limit\") VALUES($1,'signal','sns_accounts',null)",[subscription.id]);
await db.query("UPDATE contract_integrations SET enabled=true WHERE product_id='signal'");

for(const [index,role,products] of [[4,'manager',['signal']],[5,'support',['signal']],[6,'viewer',['signal']],[7,'manager',['fixture-other']]] as const){
 const user=(await db.query<{id:string}>('INSERT INTO users(name,email) VALUES($1,$2) RETURNING id',[`担当社員${index}`,`staff${index}@example.com`])).rows[0].id;
 const credential=(await db.query<{id:string}>("INSERT INTO credentials(user_id,credential_id,public_key,sign_count,device_name) VALUES($1,$2,$3,0,'fixture') RETURNING id",[user,`staff-fixture-${index}`,new Uint8Array([1,2,3])])).rows[0].id;
 staffIds[`scoped${index}`]={user,credential};
 await db.query('INSERT INTO staff(user_id,role,products) VALUES($1,$2,$3)',[user,role,JSON.stringify(products)]);
 await db.query('INSERT INTO staff_sessions(user_id,credential_id,token_hash) VALUES($1,$2,$3)',[user,credential,hash(`e2e-staff-${index}`)]);
 if(index===4){await db.query('INSERT INTO memberships(organization_id,user_id) VALUES($1,$2)',[rows[0].id,user]);await db.query("INSERT INTO invitations(organization_id,email,name,roles,reset_user_id,token_hash) VALUES($1,'staff4@example.com','担当社員4','{}',$2,$3)",[rows[0].id,user,hash('e2e-manager-registration')]);}
}
await db.query("INSERT INTO products(id,name,client_id) VALUES('fixture-other','他プロダクト（テスト）','fixture-other')");
await db.query("INSERT INTO entitlement_definitions(product_id,key,label,unit) VALUES('fixture-other','seats','テスト項目','個')");
const scopedCompany=(await db.query<{id:string}>("INSERT INTO organizations(name) VALUES('権限テスト会社') RETURNING id")).rows[0].id;
const hiddenCompany=(await db.query<{id:string}>("INSERT INTO organizations(name) VALUES('担当外の会社') RETURNING id")).rows[0].id;
for(const [organization,product] of [[scopedCompany,'signal'],[scopedCompany,'fixture-other'],[hiddenCompany,'fixture-other']]){
 const sub=(await db.query<{id:string}>("INSERT INTO subscriptions(organization_id,product_id,starts_on,note) VALUES($1,$2,'2026-01-01',$3) RETURNING id",[organization,product,product==='signal'?'公開できるメモ':'out-of-scope-marker'])).rows[0].id;
 await db.query('INSERT INTO entitlements(subscription_id,product_id,key,"limit") VALUES($1,$2,$3,5)',[sub,product,product==='signal'?'sns_accounts':'seats']);
 await db.query("INSERT INTO audit_logs(action,organization_id,target,product_id,after_value) VALUES('staff.subscription_updated',$1,$2,$3,$4)",[organization,sub,product,JSON.stringify({note:product==='signal'?'visible':'out-of-scope-marker'})]);
}
await db.query("INSERT INTO invitations(organization_id,email,name,is_admin,roles,token_hash) VALUES($1,'admin-step2@example.com','テスト管理者',true,'{\"signal\":\"owner\"}',$2)",[scopedCompany,hash('e2e-step2-admin-invitation')]);
const reassigned=(await db.query<{id:string}>("INSERT INTO organizations(name,note,created_by) VALUES('作成者でも担当外の会社','out-of-scope-marker',$1) RETURNING id",[staffIds.scoped4.user])).rows[0].id;
await db.query("INSERT INTO organization_contract_integrations(organization_id,product_id) VALUES($1,'fixture-other')",[reassigned]);
await db.query('INSERT INTO memberships(organization_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[rows[0].id,staffIds.scoped6.user]);
await db.query("INSERT INTO sessions(token_hash,user_id,credential_id,device_name,kind,expires_at,auth_at) VALUES($1,$2,$3,'fixture','pc',now()+interval '1 hour',now()-interval '2 minutes')",[hash('e2e-scoped-main-fresh-6'),staffIds.scoped6.user,staffIds.scoped6.credential]);
// Complete the recovery business flow with an in-memory mail transport, then use
// the resulting invitation in browser tests. No real mail or production identity.
const recoveryUser=(await db.query<{id:string}>("INSERT INTO users(name,email) VALUES('復旧テスト社員','recovered@example.invalid') RETURNING id")).rows[0].id;
await db.query("INSERT INTO staff(user_id,role,products) VALUES($1,'manager','[\"signal\"]')",[recoveryUser]);
await db.query('INSERT INTO memberships(organization_id,user_id) VALUES($1,$2)',[rows[0].id,recoveryUser]);
await db.query("INSERT INTO product_roles(membership_id,product,role) SELECT id,'signal','editor' FROM memberships WHERE user_id=$1",[recoveryUser]);
await db.query("INSERT INTO credentials(user_id,credential_id,public_key,sign_count,device_name) VALUES($1,'recovery-old-key',$2,0,'紛失したスマホ')",[recoveryUser,new Uint8Array([1,2,3])]);
const recoveryPool=new Pool({...createPgConfig(db),max:1});
const globalDb=globalThis as unknown as {kagimoPool?:Promise<Pool>};globalDb.kagimoPool=Promise.resolve(recoveryPool);
try{
 await recoverEmployee({user_id:owner.user,role:'owner',products:[],auth_at:new Date()},{userId:recoveryUser,organizationId:rows[0].id,reason:'Fixture recovery verified by phone',identityVerified:true},{send:async()=>{},sync:async()=>{throw Error('No Signal identity in fixture');}});
 await db.query('UPDATE invitations SET token_hash=$1 WHERE reset_user_id=$2 AND revoked_at IS NULL',[hash('e2e-recovery-invitation'),recoveryUser]);
 const companyActor={user_id:owner.user,role:'owner',products:[],auth_at:new Date()};
 const sameEmailCompany=await createCustomerCompany(companyActor,{name:'ZZ Same-email fixture',adminName:'同じメールの管理者',adminEmail:'same-email-admin@example.invalid',productId:'signal'},async()=>{throw Error('Company registration must not send mail');});
 await inviteCustomer(companyActor,{organizationId:sameEmailCompany.organization.id,name:'同じメールの管理者',email:'same-email-admin@example.invalid',role:'owner'},{send:async()=>{},configure:async(a,c)=>configureCustomerSignal(a,c,async(_a,_t,change)=>({subject:change.subject,signalSubject:'kagimo_customer_'+change.subject,enabled:change.enabled}))});
 await db.query('UPDATE invitations SET token_hash=$1 WHERE email=$2 AND revoked_at IS NULL',[hash('e2e-same-email-administrator'),'same-email-admin@example.invalid']);
}finally{delete globalDb.kagimoPool;await recoveryPool.end();}
const lostUser=(await db.query<{id:string}>("INSERT INTO users(name,email) VALUES('紛失操作テスト社員','lost-phone@example.invalid') RETURNING id")).rows[0].id;
await db.query("INSERT INTO staff(user_id,role,products) VALUES($1,'manager','[\"signal\"]')",[lostUser]);
await db.query('INSERT INTO memberships(organization_id,user_id) VALUES($1,$2)',[rows[0].id,lostUser]);
const lostKey=(await db.query<{id:string}>("INSERT INTO credentials(user_id,credential_id,public_key,sign_count,device_name) VALUES($1,'recovery-operation-key',$2,0,'紛失したスマホ') RETURNING id",[lostUser,new Uint8Array([1,2,3])])).rows[0].id;
await db.query('INSERT INTO staff_sessions(user_id,credential_id,token_hash) VALUES($1,$2,$3)',[lostUser,lostKey,hash('e2e-staff-recovery')]);
await db.query("INSERT INTO invitations(organization_id,email,name,roles,reset_user_id,token_hash) VALUES($1,'lost-phone@example.invalid','紛失操作テスト社員','{}',$2,$3)",[rows[0].id,lostUser,hash('e2e-old-recovery-invitation')]);
// Platform owner has no client membership or Signal product role in the home company.
const operationalOwner=(await db.query<{id:string}>("INSERT INTO users(name,email) VALUES('運営owner','operator-owner@example.invalid') RETURNING id")).rows[0].id;
await db.query("INSERT INTO staff(user_id,role) VALUES($1,'owner')",[operationalOwner]);
await db.query('INSERT INTO memberships(organization_id,user_id) VALUES($1,$2)',[rows[0].id,operationalOwner]);
await db.query("INSERT INTO signal_login_access(user_id,organization_id,enabled,sync_status) VALUES($1,$2,true,'ready')",[operationalOwner,rows[0].id]);
await db.query("INSERT INTO invitations(organization_id,name,email,roles,reset_user_id,token_hash) VALUES($1,'運営owner','operator-owner@example.invalid','{}',$2,$3)",[rows[0].id,operationalOwner,hash('e2e-operator-owner')]);
for(const companyName of ['ZZ Operator client A','ZZ Operator client B']){
 const clientCompany=(await db.query<{id:string}>('INSERT INTO organizations(name) VALUES($1) RETURNING id',[companyName])).rows[0].id;
 await db.query("INSERT INTO organization_contract_integrations(organization_id,product_id) VALUES($1,'signal')",[clientCompany]);
 await db.query("INSERT INTO subscriptions(organization_id,product_id,starts_on) VALUES($1,'signal','2020-01-01')",[clientCompany]);
}

// Independent employee for personal settings and device-pairing coverage.
const settingsUser=(await db.query<{id:string}>("INSERT INTO users(name,email) VALUES('端末管理テスト社員','settings@example.invalid') RETURNING id")).rows[0].id;
await db.query("INSERT INTO staff(user_id,role) VALUES($1,'viewer')",[settingsUser]);
await db.query('INSERT INTO memberships(organization_id,user_id) VALUES($1,$2)',[rows[0].id,settingsUser]);
await db.query("INSERT INTO invitations(organization_id,email,name,roles,reset_user_id,token_hash) VALUES($1,'settings@example.invalid','端末管理テスト社員','{}',$2,$3)",[rows[0].id,settingsUser,hash('e2e-settings-registration')]);

await db.query('INSERT INTO staff_sessions(user_id,credential_id,token_hash) VALUES($1,$2,$3)',[staffIds.viewer2.user,staffIds.viewer2.credential,hash('e2e-staff-logout')]);

const personalReader=(await db.query<{id:string}>("INSERT INTO users(name,email) VALUES('端末表示テスト社員','settings-reader@example.invalid') RETURNING id")).rows[0].id;
await db.query("INSERT INTO staff(user_id,role) VALUES($1,'viewer')",[personalReader]);
const readerKey=(await db.query<{id:string}>("INSERT INTO credentials(user_id,credential_id,public_key,sign_count,device_name) VALUES($1,'personal-reader-key',$2,0,'確認用の端末') RETURNING id",[personalReader,new Uint8Array([1,2,3])])).rows[0].id;
await db.query('INSERT INTO staff_sessions(user_id,credential_id,token_hash) VALUES($1,$2,$3)',[personalReader,readerKey,hash('e2e-personal-reader')]);
// Isolated company authorization fixtures, including suspended cross-company membership.
const isolationOrgs=(await db.query<{id:string}>("INSERT INTO organizations(name) VALUES('Isolation A'),('Isolation B') RETURNING id")).rows;
for(const [index,name] of ['admin','shared','single','employee','outsider','suspended-shared'].entries()){
 const user=(await db.query<{id:string}>('INSERT INTO users(name,email) VALUES($1,$2) RETURNING id',[`isolation-${name}`,`isolation-${name}@example.invalid`])).rows[0].id;
 const key=(await db.query<{id:string}>("INSERT INTO credentials(user_id,credential_id,public_key,sign_count,device_name) VALUES($1,$2,$3,0,'isolation') RETURNING id",[user,`isolation-${name}`,new Uint8Array([1])])).rows[0].id;
 await db.query('INSERT INTO memberships(organization_id,user_id,is_admin) VALUES($1,$2,$3)',[isolationOrgs[name==='outsider'?1:0].id,user,name==='admin']);
 if(name==='shared'||name==='suspended-shared')await db.query('INSERT INTO memberships(organization_id,user_id,status) VALUES($1,$2,$3)',[isolationOrgs[1].id,user,name==='shared'?'active':'suspended']);
 if(name==='employee')await db.query("INSERT INTO staff(user_id,role) VALUES($1,'viewer')",[user]);
 await db.query("INSERT INTO sessions(user_id,credential_id,token_hash,kind,device_name,expires_at) VALUES($1,$2,$3,'mobile','isolation',now()+interval '1 day')",[user,key,hash(`e2e-isolation-${name}`)]);
 await db.query("INSERT INTO audit_logs(action,user_id,organization_id,target) VALUES('isolation.visible',$1,$2,$3),('isolation.hidden',$1,$4,$5),('isolation.personal',$1,NULL,$6)",[user,isolationOrgs[0].id,`visible-${index}`,isolationOrgs[1].id,`hidden-${index}`,`personal-${index}`]);
}
const terminationUser=(await db.query<{id:string}>("INSERT INTO users(name,email) VALUES('解約確認担当','termination@example.invalid') RETURNING id")).rows[0].id;
await db.query("INSERT INTO staff(user_id,role,products) VALUES($1,'manager','[\"signal\"]')",[terminationUser]);
await db.query('INSERT INTO memberships(organization_id,user_id) VALUES($1,$2)',[rows[0].id,terminationUser]);
const terminationKey=(await db.query<{id:string}>("INSERT INTO credentials(user_id,credential_id,public_key,sign_count,device_name) VALUES($1,'termination-fixture',$2,0,'fixture') RETURNING id",[terminationUser,new Uint8Array([1])])).rows[0].id;
await db.query('INSERT INTO staff_sessions(user_id,credential_id,token_hash) VALUES($1,$2,$3)',[terminationUser,terminationKey,hash('e2e-termination-staff')]);
await db.query("INSERT INTO invitations(organization_id,name,email,roles,reset_user_id,token_hash) VALUES($1,'解約確認担当','termination@example.invalid','{}',$2,$3)",[rows[0].id,terminationUser,hash('e2e-termination-registration')]);
await db.exec(await readFile('db/012-admin-integrations.sql','utf8'));
await db.close();
