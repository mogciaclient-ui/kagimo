import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,verify,createHash} from 'node:crypto';
import {identityToken} from '../src/lib/signal-identity-client';
test('identity management tokens bind the exact body, fresh owner authentication and a separate audience',()=>{
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048}),now=1800000000;
 const env={NODE_ENV:'test' as const,SIGNAL_IDENTITY_PRIVATE_KEY:privateKey.export({format:'pem',type:'pkcs8'}).toString(),SIGNAL_IDENTITY_KEY_ID:'identity-test'};
 const token=identityToken('actor',new Date(now*1000),'payload',env,now),parts=token.split('.'),claims=JSON.parse(Buffer.from(parts[1],'base64url').toString());
 assert.equal(verify('RSA-SHA256',Buffer.from(parts[0]+'.'+parts[1]),publicKey,Buffer.from(parts[2],'base64url')),true);
 assert.equal(claims.scope,'signal:identity:write');assert.equal(claims.body_sha256,createHash('sha256').update('payload').digest('hex'));
 assert.equal(claims.aud,'https://signal-tool.com/api/management/identities');
 assert.throws(()=>identityToken('actor',new Date((now-601)*1000),'payload',env,now));
});
