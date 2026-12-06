import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID,verify} from 'node:crypto';
import {managementToken,readSignalManagement,signalOrganization} from '../src/lib/signal-management';
import {signalFixture} from './fixtures/signal-management';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const env:NodeJS.ProcessEnv={NODE_ENV:'test',SIGNAL_MANAGEMENT_ENABLED:'1',SIGNAL_MANAGEMENT_KEY_ID:'management-test',SIGNAL_MANAGEMENT_PRIVATE_KEY:privateKey.export({format:'pem',type:'pkcs8'}).toString()};
const actor=randomUUID(),organization=randomUUID();

const claims=(token:string)=>JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString());
test('management JWT uses a separate RSA key and binds actor and explicit company scope for 60 seconds',()=>{
 const token=managementToken(actor,[organization],env,1800000000),[header,payload,signature]=token.split('.');
 assert.equal(verify('RSA-SHA256',Buffer.from(`${header}.${payload}`),publicKey,Buffer.from(signature,'base64url')),true);
 assert.deepEqual(JSON.parse(Buffer.from(header,'base64url').toString()),{alg:'RS256',typ:'JWT',kid:'management-test'});
 assert.deepEqual(claims(token),{iss:'https://www.kagimo.app',aud:'https://signal-tool.com/api/management',sub:'kagimo-signal-management',iat:1800000000,exp:1800000060,scope:'signal:management:read',actor_subject:actor,organization_ids:[organization]});
 assert.throws(()=>managementToken(actor,['*'],env));assert.throws(()=>managementToken(actor,[organization,organization],env));assert.throws(()=>managementToken('browser-actor',[organization],env));
 assert.throws(()=>managementToken(actor,[organization],{...env,SIGNAL_MANAGEMENT_PRIVATE_KEY:publicKey.export({format:'pem',type:'spki'}).toString()}));
});
test('server-only reads paginate within explicit scopes and remove undocumented fields',async()=>{
 const ids=Array.from({length:101},()=>randomUUID()).sort();let calls=0;
 const fetcher=(async(input,init)=>{
  calls++;const url=new URL(String(input));assert.equal(url.origin,'https://signal-tool.com');assert.equal(init?.method,'GET');assert.equal(init?.cache,'no-store');assert.equal(init?.redirect,'error');
  const token=(init!.headers as {Authorization:string}).Authorization.slice(7),scope=claims(token);assert.equal(scope.actor_subject,actor);assert.ok(scope.organization_ids.length<=100);assert.ok(!scope.organization_ids.includes('*'));
  const page=scope.organization_ids.filter((id:string)=>!url.searchParams.get('after')||id>url.searchParams.get('after')!).slice(0,50);
  const remain=scope.organization_ids.filter((id:string)=>id>page.at(-1)!).length;
  return Response.json({asOf:'2026-12-06T05:00:00Z',items:page.map((id:string)=>({...signalFixture(id),apiKey:'must-not-escape'})),nextCursor:remain?page.at(-1):null},{headers:{'x-request-id':randomUUID()}});
 }) as typeof fetch;
 const result=await readSignalManagement(actor,ids,false,env,fetcher);assert.equal(result.status,'ready');assert.equal(result.items.length,101);assert.equal(calls,3);assert.equal(JSON.stringify(result).includes('must-not-escape'),false);assert.equal(result.items[0].workspaces[0].snsAccounts[0].lastSyncedAt,null);
});
test('upstream failures and unrequested companies never appear as zero usage or usable data',async()=>{
 for(const [code,status] of [[401,'authentication_failed'],[403,'forbidden'],[404,'not_ready'],[503,'unavailable']] as const){
  const response=await readSignalManagement(actor,[organization],true,env,(async()=>Response.json({error:'private upstream error'},{status:code,headers:{'x-request-id':'request-safe'}})) as typeof fetch);
  assert.equal(response.status,status);assert.deepEqual(response.items,[]);assert.deepEqual(response.requestIds,['request-safe']);assert.equal(JSON.stringify(response).includes('private upstream error'),false);
 }
 const foreign=await readSignalManagement(actor,[organization],true,env,(async()=>Response.json({asOf:'2026-12-06T05:00:00Z',...signalFixture(randomUUID())})) as typeof fetch);assert.equal(foreign.status,'invalid_response');assert.deepEqual(foreign.items,[]);
 const unavailable=await readSignalManagement(actor,[organization],true,env,(async()=>{throw Error('Authorization private');}) as typeof fetch);assert.equal(unavailable.status,'unavailable');assert.deepEqual(unavailable.items,[]);
 let called=false;const disabled=await readSignalManagement(actor,[organization],true,{...env,SIGNAL_MANAGEMENT_ENABLED:'0'},(async()=>{called=true;return Response.json({});}) as typeof fetch);assert.equal(disabled.status,'disabled');assert.equal(called,false);
 assert.throws(()=>signalOrganization({...signalFixture(),contract:{can_login:true}}));
 assert.throws(()=>signalOrganization({...signalFixture(),usage:{...signalFixture().usage,aiRequests:-1}}));
});
