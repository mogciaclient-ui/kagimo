import {generateKeyPairSync,randomBytes} from 'node:crypto';
const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...privateKey.export({format:'jwk'}),use:'sig',alg:'RS256',kid:randomBytes(12).toString('hex')};
console.log(`OIDC_JWKS='${JSON.stringify({keys:[jwk]})}'`);
console.log(`OIDC_COOKIE_KEYS=${randomBytes(48).toString('base64url')}`);
