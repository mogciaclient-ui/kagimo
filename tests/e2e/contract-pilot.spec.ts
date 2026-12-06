import {test,expect} from '@playwright/test';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
test('live company-scoped contract API stops Signal decisions and never releases old reservations on resume',async({request})=>{
 const signal=await import(pathToFileURL(path.resolve('.local/signal-login-pilot/lib/kagimo-contract.ts')).href);
 const {seed}=await import(pathToFileURL(path.resolve('.local/signal-login-pilot/lib/seed.ts')).href);
 const headers={origin:'http://localhost:43827',cookie:'kg_staff=e2e-staff-1'};
 const organizations=await (await request.get('/api/staff/organizations',{headers})).json(),org=organizations.find((o:any)=>o.name==='MOGCIA');
 const workspace='44444444-4444-4444-8444-444444444444';
 const env={KAGIMO_CONTRACT_PILOT_ENABLED:'1',KAGIMO_CONTRACT_PILOT_SCOPE:JSON.stringify([{workspaceId:workspace,organizationId:org.id}]),KAGIMO_CONTRACT_CLIENT_ID:'signal-company-'+org.id,KAGIMO_CONTRACT_CLIENT_SECRET:'e2e-company-contract-secret'};
 const transport=(async(url:string,init:any)=>{
  const response=await request.fetch(url.replace('https://www.kagimo.app','http://localhost:43827'),{method:init.method||'GET',headers:init.headers,data:init.body});
  return new Response(await response.text(),{status:response.status(),headers:{'Content-Type':'application/json'}});
 }) as typeof fetch;
 const services={env,fetch:transport,db:()=>({query:async()=>({rowCount:1,rows:[{}]})}) as any};
 const initial=await signal.workspaceContract(workspace,services);signal.requireContract(initial);expect(initial.can_login).toBe(true);
 const state=seed();state.posts[0].status='scheduled';state.posts[0].contractEpoch=initial.publication_epoch;
 let detail=await (await request.get('/api/staff/organizations/'+org.id,{headers})).json(),sub=detail.subscriptions.find((s:any)=>s.product_id==='signal');
 expect((await request.post('/api/staff/subscription-state',{headers,data:{id:sub.id,revision:sub.revision,status:'suspended',reason:'会社限定の契約停止テスト'}})).status()).toBe(200);
 const paused=await signal.workspaceContract(workspace,services);expect(paused.can_login).toBe(false);expect(()=>signal.requireContract(paused)).toThrow();
 detail=await (await request.get('/api/staff/organizations/'+org.id,{headers})).json();sub=detail.subscriptions.find((s:any)=>s.product_id==='signal');
 expect((await request.post('/api/staff/subscription-state',{headers,data:{id:sub.id,revision:sub.revision,status:'active',reason:'会社限定テスト後の再開'}})).status()).toBe(200);
 const resumed=await signal.workspaceContract(workspace,services);signal.requireContract(resumed);expect(resumed.publication_epoch).not.toBe(initial.publication_epoch);
 signal.holdPreviousReservations(state,resumed);expect(state.posts[0].status).toBe('draft');expect(state.posts[0].approvedVersion).toBeNull();
 const token=await (await request.post('/api/v1/token',{headers:{Authorization:'Basic '+Buffer.from(env.KAGIMO_CONTRACT_CLIENT_ID+':'+env.KAGIMO_CONTRACT_CLIENT_SECRET).toString('base64')},form:{grant_type:'client_credentials'}})).json();
 const other=organizations.find((o:any)=>o.id!==org.id);
 expect((await request.get(`/api/v1/organizations/${other.id}/subscriptions/signal`,{headers:{Authorization:'Bearer '+token.access_token}})).status()).toBe(403);
 expect(await signal.workspaceContract('55555555-5555-4555-8555-555555555555',services)).toBeNull();
});
