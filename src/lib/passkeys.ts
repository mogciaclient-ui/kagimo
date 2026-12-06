import {browserSupportsWebAuthn,startAuthentication as authenticate,startRegistration as register} from '@simplewebauthn/browser';
function ensureSupport(){
 if(!window.isSecureContext)throw new Error('パスキーには安全な接続が必要です 正規のkagimo.appをブラウザで直接開いてください');
 if(!browserSupportsWebAuthn())throw new Error('このブラウザではパスキーを利用できません Safari・Chromeを更新して直接開くか、会社で許可された別の端末をお使いください');
 // A missing platform authenticator does not mean WebAuthn is unsupported: a FIDO2 key may still work.
}
export async function startRegistration(options:Parameters<typeof register>[0]){ensureSupport();return register(options);}
export async function startAuthentication(options:Parameters<typeof authenticate>[0]){ensureSupport();return authenticate(options);}
