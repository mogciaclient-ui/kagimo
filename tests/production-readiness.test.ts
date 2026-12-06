import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes} from 'node:crypto';
import {productionReadiness} from '../src/lib/production-readiness';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
function environment():NodeJS.ProcessEnv{return {NODE_ENV:'production',
 ADMIN_ORIGIN:'https://admin.kagimo.app',APP_ORIGIN:'https://kagimo.app',RP_ID:'kagimo.app',DATABASE_URL:'postgresql://runtime:unit-test-password@localhost/kagimo?host=/cloudsql/project:region:instance',
 RESEND_API_KEY:'re_unit_test_only',MAIL_FROM:'kagimo. <noreply@kagimo.app>',SIGNAL_CLIENT_ID:'signal',SIGNAL_REDIRECT_URI:'https://signal-tool.com/api/kagimo/callback',
 OIDC_COOKIE_KEYS:randomBytes(48).toString('base64url'),OIDC_JWKS:JSON.stringify({keys:[{...privateKey.export({format:'jwk'}),kid:'test',alg:'RS256',use:'sig'}]})
};}
test('production preflight accepts Cloud SQL socket configuration without exposing credentials',()=>{
 const env=environment(),checks=productionReadiness(env);
 assert.ok(productionReadiness({...env,APP_ORIGIN:'https://www.kagimo.app'}).every(check=>check.ok));assert.ok(checks.every(check=>check.ok));
 const output=JSON.stringify(checks);for(const secret of [env.DATABASE_URL,env.RESEND_API_KEY,env.OIDC_COOKIE_KEYS,env.OIDC_JWKS])assert.ok(!output.includes(secret!));
});
test('production preflight refuses local database, mismatched RP/callback and public-only signing keys',()=>{
 const env={...environment(),LOCAL_DATABASE:'embedded',RP_ID:'localhost',DATABASE_URL:'postgresql://runtime:unit-test-password@localhost/kagimo',SIGNAL_REDIRECT_URI:'https://other.example/callback',OIDC_COOKIE_KEYS:'short',OIDC_JWKS:JSON.stringify({keys:[{...publicKey.export({format:'jwk'}),kid:'test',alg:'RS256',use:'sig'}]})};
 const failed=productionReadiness(env).filter(check=>!check.ok).map(check=>check.name);
 for(const name of ['LOCAL_DATABASE','RP_ID','DATABASE_URL','SIGNAL_REDIRECT_URI','OIDC_COOKIE_KEYS','OIDC_JWKS'])assert.ok(failed.includes(name));
});
