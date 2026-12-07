import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,verify,createHash} from 'node:crypto';
import {identityToken,syncSignalIdentity,customerIdentityToken,syncSignalCustomer} from '../src/lib/signal-identity-client';
test('identity management tokens bind the exact body, fresh owner authentication and a separate audience',()=>{
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048}),now=1800000000;
 const env={NODE_ENV:'test' as const,SIGNAL_IDENTITY_PRIVATE_KEY:privateKey.export({format:'pem',type:'pkcs8'}).toString(),SIGNAL_IDENTITY_KEY_ID:'identity-test'};
 const token=identityToken('actor',new Date(now*1000),'payload',env,now),parts=token.split('.'),claims=JSON.parse(Buffer.from(parts[1],'base64url').toString());
 assert.equal(verify('RSA-SHA256',Buffer.from(parts[0]+'.'+parts[1]),publicKey,Buffer.from(parts[2],'base64url')),true);
 assert.equal(claims.scope,'signal:identity:write');assert.equal(claims.body_sha256,createHash('sha256').update('payload').digest('hex'));
 assert.equal(claims.aud,'https://signal-tool.com/api/management/identities');
 assert.throws(()=>identityToken('actor',new Date((now-601)*1000),'payload',env,now));
});

test('customer issuance uses a distinct signed audience and requires exact company and role acknowledgement',async()=>{
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const previous={key:process.env.SIGNAL_IDENTITY_PRIVATE_KEY,kid:process.env.SIGNAL_IDENTITY_KEY_ID,enabled:process.env.SIGNAL_CUSTOMER_IDENTITY_ENABLED};
 process.env.SIGNAL_IDENTITY_PRIVATE_KEY=privateKey.export({format:'pem',type:'pkcs8'}).toString();process.env.SIGNAL_IDENTITY_KEY_ID='customer-test';
 const change={operationId:'operation',organizationId:'company',subject:'customer',name:'Customer',email:'customer@example.invalid',role:'viewer' as const,enabled:true};
 let calls=0;
 const fetcher:typeof fetch=async(url,options)=>{
  calls++;assert.equal(url,'https://signal-tool.com/api/management/customer-identities');
  const jwt=String((options?.headers as Record<string,string>).Authorization).slice(7).split('.');
  const claims=JSON.parse(Buffer.from(jwt[1],'base64url').toString());
  assert.equal(claims.scope,'signal:customer-identity:write');assert.equal(claims.aud,url);
  assert.equal(verify('RSA-SHA256',Buffer.from(jwt[0]+'.'+jwt[1]),publicKey,Buffer.from(jwt[2],'base64url')),true);
  assert.equal(claims.body_sha256,createHash('sha256').update(String(options?.body)).digest('hex'));
  return Response.json({subject:change.subject,signalSubject:'kagimo_customer',organizationId:change.organizationId,role:change.role,enabled:true});
 };
 try{
  delete process.env.SIGNAL_CUSTOMER_IDENTITY_ENABLED;
  await assert.rejects(()=>syncSignalCustomer('owner',new Date(),change,fetcher));assert.equal(calls,0);
  process.env.SIGNAL_CUSTOMER_IDENTITY_ENABLED='1';
  assert.equal((await syncSignalCustomer('owner',new Date(),change,fetcher)).signalSubject,'kagimo_customer');
  for(const mismatch of [{organizationId:'other',role:'viewer'},{organizationId:'company',role:'owner'}])await assert.rejects(()=>syncSignalCustomer('owner',new Date(),change,async()=>Response.json({subject:'customer',signalSubject:'kagimo_customer',enabled:true,...mismatch})));
  const token=customerIdentityToken('owner',new Date(),JSON.stringify(change));assert.ok(token);
 }finally{for(const [key,value] of [['SIGNAL_IDENTITY_PRIVATE_KEY',previous.key],['SIGNAL_IDENTITY_KEY_ID',previous.kid],['SIGNAL_CUSTOMER_IDENTITY_ENABLED',previous.enabled]]){if(value===undefined)delete process.env[key!];else process.env[key!]=value;}}
});

test('identity responses are bounded and must confirm the requested person and state',async()=>{
 const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const old={key:process.env.SIGNAL_IDENTITY_PRIVATE_KEY,kid:process.env.SIGNAL_IDENTITY_KEY_ID};
 process.env.SIGNAL_IDENTITY_PRIVATE_KEY=privateKey.export({format:'pem',type:'pkcs8'}).toString();process.env.SIGNAL_IDENTITY_KEY_ID='response-test';
 const change={operationId:'operation',organizationId:'organization',subject:'person',name:'Person',email:'person@example.invalid',enabled:true};
 try{
  const result=await syncSignalIdentity('actor',new Date(),change,async()=>Response.json({subject:'person',signalSubject:'kagimo_person',enabled:true}));assert.equal(result.signalSubject,'kagimo_person');
  await assert.rejects(()=>syncSignalIdentity('actor',new Date(),change,async()=>Response.json({subject:'other',signalSubject:'kagimo_other',enabled:true})));
  await assert.rejects(()=>syncSignalIdentity('actor',new Date(),change,async()=>new Response('x'.repeat(9000))));
 }finally{for(const [key,value] of [['SIGNAL_IDENTITY_PRIVATE_KEY',old.key],['SIGNAL_IDENTITY_KEY_ID',old.kid]]){if(value===undefined)delete process.env[key!];else process.env[key!]=value;}}
});
