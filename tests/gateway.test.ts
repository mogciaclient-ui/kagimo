import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createGatewayAuthorizer} from '../infra/gateway/authorize.mjs';
test('fixed-IP VM authorizer distrusts headers and rechecks live OIDC access on every request',async()=>{
 let allowed=true,calls=0;
 const handler=createGatewayAuthorizer({issuer:'https://identity.example',organizationId:'company-a',fetcher:async(url:any,options:any)=>{
  calls++;
  if(String(url).includes('4180')){assert.deepEqual(Object.keys(options.headers).sort(),['X-Original-URL','cookie'].sort());return new Response(null,{status:202,headers:{'x-auth-request-access-token':'opaque-token'}});}
  assert.equal(options.headers.Authorization,'Bearer opaque-token');return allowed?Response.json({sub:'verified-user',email:'verified@example.invalid',org_id:'company-a'}):new Response(null,{status:401});
 }});
 async function request(){let status=0,headers:any={};const res={writeHead(s:number,h:any={}){status=s;headers=h;return this;},end(){}};await handler({url:'/authorize',headers:{cookie:'encrypted-cookie','x-kagimo-user':'attacker','x-kagimo-email':'attacker@example.invalid'}},res);return {status,headers};}
 const first=await request();assert.equal(first.status,204);assert.equal(first.headers['X-Kagimo-User'],'verified-user');allowed=false;assert.equal((await request()).status,401);assert.equal(calls,4);
 const config=await readFile('infra/gateway/nginx.conf.example','utf8');assert.match(config,/proxy_pass_request_headers off/);assert.match(config,/proxy_set_header X-Kagimo-User \$kg_user/);assert.match(config,/internal;/);
});
test('gateway health probes run from the VM and distinguish an unavailable upstream',async()=>{
 let healthy=true,probes=0;
 const handler=createGatewayAuthorizer({issuer:'https://identity.example',organizationId:'company-a',originHealthURL:'https://legacy.example/health',fetcher:async()=>{probes++;return new Response(null,{status:healthy?200:503});}});
 let status=0;const res={writeHead(s:number){status=s;return this;},end(){}};
 await handler({url:'/health',headers:{}},res);assert.equal(status,200);healthy=false;await handler({url:'/health',headers:{}},res);assert.equal(status,503);assert.equal(probes,6);
});
