import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,verify,createHash} from 'node:crypto';
import {identityToken,syncSignalIdentity} from '../src/lib/signal-identity-client';
test('identity management tokens bind the exact body, fresh owner authentication and a separate audience',()=>{
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048}),now=1800000000;
 const env={NODE_ENV:'test' as const,SIGNAL_IDENTITY_PRIVATE_KEY:privateKey.export({format:'pem',type:'pkcs8'}).toString(),SIGNAL_IDENTITY_KEY_ID:'identity-test'};
 const token=identityToken('actor',new Date(now*1000),'payload',env,now),parts=token.split('.'),claims=JSON.parse(Buffer.from(parts[1],'base64url').toString());
 assert.equal(verify('RSA-SHA256',Buffer.from(parts[0]+'.'+parts[1]),publicKey,Buffer.from(parts[2],'base64url')),true);
 assert.equal(claims.scope,'signal:identity:write');assert.equal(claims.body_sha256,createHash('sha256').update('payload').digest('hex'));
 assert.equal(claims.aud,'https://signal-tool.com/api/management/identities');
 assert.throws(()=>identityToken('actor',new Date((now-601)*1000),'payload',env,now));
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
