import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPair,exportJWK,SignJWT} from 'jose';
import {verifiedMilqaOwner} from '../src/lib/milqa-invitations';
test('milqa invitation verifies dedicated signed owner claim and fresh MFA; Signal and employee roles cannot grant access',async()=>{
 const pair=await generateKeyPair('RS256');const jwk={...await exportJWK(pair.publicKey),kid:'fixture',alg:'RS256',use:'sig'};
 const env={NODE_ENV:'test',MILQA_OIDC_ENABLED:'1',MILQA_CLIENT_ID:'milqa',OIDC_JWKS:JSON.stringify({keys:[jwk]})} as NodeJS.ProcessEnv;
 const auth=Math.floor(Date.now()/1000);const claims={role:'authenticated',auth_time:auth,milqa:{version:1,client_id:'milqa',organizations:[{id:'11111111-1111-4111-8111-111111111111',role:'owner'}],assurance:{auth_time:auth,acr:'urn:kagimo:acr:webauthn-uv',amr:['webauthn','user_verification']}}};
 const sign=(data:any,aud='milqa',issuer='https://www.kagimo.app')=>new SignJWT(data).setProtectedHeader({alg:'RS256',kid:'fixture'}).setSubject('22222222-2222-4222-8222-222222222222').setIssuer(issuer).setAudience(aud).setIssuedAt().setExpirationTime('1h').sign(pair.privateKey);
 assert.equal((await verifiedMilqaOwner(await sign(claims),env)).organization,'11111111-1111-4111-8111-111111111111');
 for(const value of [{...claims,milqa:{...claims.milqa,client_id:'signal'}},{...claims,milqa:{...claims.milqa,organizations:[{id:'11111111-1111-4111-8111-111111111111',role:'viewer'}]}},{...claims,auth_time:auth-4000},{...claims,milqa:{...claims.milqa,assurance:{...claims.milqa.assurance,amr:['pwd']}}},{...claims,milqa:{...claims.milqa,organizations:[...claims.milqa.organizations,...claims.milqa.organizations]}}])await assert.rejects(async()=>verifiedMilqaOwner(await sign(value),env));
 await assert.rejects(()=>verifiedMilqaOwner(awaitToken('bad'),env));
 await assert.rejects(async()=>verifiedMilqaOwner(await sign(claims,'signal'),env));
 await assert.rejects(async()=>verifiedMilqaOwner(await sign(claims,'milqa','https://other.example'),env));
 function awaitToken(x:string){return x;}
});
