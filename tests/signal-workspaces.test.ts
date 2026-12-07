import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,verify} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {createPgConfig} from '@electric-sql/pglite/node-postgres';
import {Pool} from 'pg';
import {requestSignalWorkspaces,listSignalWorkspaces,connectSignalWorkspace,type WorkspaceWrite} from '../src/lib/signal-workspaces';
const org='11111111-1111-4111-8111-111111111111',workspace='22222222-2222-4222-8222-222222222222',other='33333333-3333-4333-8333-333333333333';
const actor={user_id:'44444444-4444-4444-8444-444444444444',role:'owner',products:[],auth_at:new Date()};
test('workspace transport binds company and exact body, sanitizes responses, and rejects mismatched or oversized results',async()=>{
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const env={NODE_ENV:'test' as const,SIGNAL_WORKSPACE_MANAGEMENT_ENABLED:'1',SIGNAL_IDENTITY_PRIVATE_KEY:privateKey.export({format:'pem',type:'pkcs8'}).toString(),SIGNAL_IDENTITY_KEY_ID:'workspace-test'};
 const request={action:'list' as const,organizationId:org,search:''};let calls=0;
 const fetcher:typeof fetch=async(url,options)=>{
  calls++;assert.equal(url,'https://signal-tool.com/api/management/workspace-links');assert.equal(options?.redirect,'error');
  const token=(options?.headers as Record<string,string>).Authorization.slice(7).split('.'),claims=JSON.parse(Buffer.from(token[1],'base64url').toString());
  assert.equal(claims.scope,'signal:workspace:manage');assert.equal(claims.aud,url);assert.equal(claims.actor_subject,actor.user_id);
  assert.equal(claims.body_sha256,createHash('sha256').update(String(options?.body)).digest('hex'));
  assert.ok(verify('RSA-SHA256',Buffer.from(token[0]+'.'+token[1]),publicKey,Buffer.from(token[2],'base64url')));
  return Response.json({organizationId:org,current:null,items:[{id:workspace,name:'Customer workspace',secret:'must not forward'}],nextCursor:null,secret:'must not forward'});
 };
 assert.deepEqual(await requestSignalWorkspaces(actor,request,env,fetcher),{organizationId:org,current:null,items:[{id:workspace,name:'Customer workspace'}],nextCursor:null});
 await assert.rejects(()=>requestSignalWorkspaces({...actor,role:'manager'},request,env,fetcher));
 await assert.rejects(()=>requestSignalWorkspaces({...actor,auth_at:new Date(Date.now()-601000)},request,env,fetcher));
 await assert.rejects(()=>requestSignalWorkspaces(actor,request,{...env,SIGNAL_WORKSPACE_MANAGEMENT_ENABLED:'0'},fetcher));assert.equal(calls,1);
 for(const payload of [{organizationId:other,current:null,items:[],nextCursor:null},{organizationId:org,current:null,items:[{id:workspace,name:'a'},{id:workspace,name:'b'}],nextCursor:null},{organizationId:org,current:null,items:[],nextCursor:'invalid'}])await assert.rejects(()=>requestSignalWorkspaces(actor,request,env,async()=>Response.json(payload)));
 await assert.rejects(()=>requestSignalWorkspaces(actor,request,env,async()=>new Response('x'.repeat(65537))));
 const write:WorkspaceWrite={action:'link',organizationId:org,operationId:other,workspaceId:workspace,reason:'Explicit company match'};
 await assert.rejects(()=>requestSignalWorkspaces(actor,write,env,async()=>Response.json({organizationId:org,operationId:other,workspace:{id:other,name:'Other company'}})));
 await assert.rejects(()=>requestSignalWorkspaces(actor,{...write,action:'create',workspaceId:undefined,name:'Expected name'},env,async()=>Response.json({organizationId:org,operationId:other,workspace:{id:workspace,name:'Wrong name'}})));
 await assert.rejects(()=>requestSignalWorkspaces(actor,write,env,async()=>new Response('',{status:409})),/既に接続/);
});

test('workspace connection is owner-only, journals ambiguous failures, and reuses the exact operation after reloading',async()=>{
 const db=new PGlite('memory://',{extensions:{pgcrypto}}),pool=new Pool({...createPgConfig(db),max:1});const globalDb=globalThis as unknown as {kagimoPool?:Promise<Pool>};globalDb.kagimoPool=Promise.resolve(pool);
 try{
  for(const f of ['001-init','002-contracts','003-contracts-step2','004-staff-auth-time','005-operations','006-staff-onboarding'])await db.exec(await readFile(`db/${f}.sql`,'utf8'));
  await db.query("INSERT INTO organizations(id,name) VALUES($1,'Customer')",[org]);
  await db.query("INSERT INTO users(id,name,email) VALUES($1,'Owner','owner@example.invalid')",[actor.user_id]);
  const input={action:'create',organizationId:org,name:'Customer workspace',reason:'Company onboarding',confirmed:true};
  const operations:WorkspaceWrite[]=[];
  const failing:typeof requestSignalWorkspaces=async(_actor,r)=>{operations.push(r as WorkspaceWrite);throw Error('Lost upstream response');};
  await assert.rejects(()=>connectSignalWorkspace({...actor,role:'manager'},input,failing));
  await assert.rejects(()=>connectSignalWorkspace(actor,{...input,confirmed:false},failing));
  await assert.rejects(()=>connectSignalWorkspace(actor,{...input,action:'link',workspaceId:'invalid'},failing));
  await assert.rejects(()=>connectSignalWorkspace(actor,input,failing));
  await assert.rejects(()=>connectSignalWorkspace(actor,input,failing));
  assert.equal(operations.length,2);assert.deepEqual(operations[0],operations[1]);
  const successful:typeof requestSignalWorkspaces=async(_actor,r)=>{if(r.action==='list')return {organizationId:org,current:{id:workspace,name:'Customer workspace'},items:[],nextCursor:null};operations.push(r);return {organizationId:r.organizationId,operationId:r.operationId,workspace:{id:workspace,name:'Customer workspace'}};};
  const result=await connectSignalWorkspace(actor,input,successful);assert.equal(result.workspace.id,workspace);assert.deepEqual(operations[1],operations[2]);
  assert.equal((await listSignalWorkspaces(actor,org,'',undefined,successful)).current?.id,workspace);
  const logs=(await db.query<{action:string}>("SELECT action FROM audit_logs ORDER BY id")).rows;
  assert.deepEqual(logs.map(r=>r.action),['staff.signal_workspace_failed','staff.signal_workspace_failed','staff.signal_workspace_connected']);
  await db.query("UPDATE organizations SET status='suspended' WHERE id=$1",[org]);
  await assert.rejects(()=>connectSignalWorkspace(actor,input,successful));assert.equal(operations.length,3);
 }finally{delete globalDb.kagimoPool;await pool.end();await db.close();}
});
