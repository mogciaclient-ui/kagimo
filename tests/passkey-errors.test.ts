import test from 'node:test';
import assert from 'node:assert/strict';
import {passkeyErrorMessage} from '../src/lib/passkey-errors';
test('NotAllowedError is not misreported as proof of unsupported hardware',()=>{
 const e=new Error();e.name='NotAllowedError';const result=passkeyErrorMessage(e)!;
 assert.match(result,/キャンセル/);assert.match(result,/時間切れ/);assert.match(result,/鍵が見つからない/);assert.doesNotMatch(result,/非対応です/);
});
test('library-wrapped NotAllowedError retains an actionable explanation',()=>{
 const e=Object.assign(new Error(),{code:'ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY',cause:{name:'NotAllowedError'}});
 assert.match(passkeyErrorMessage(e)!,/本人確認を完了できませんでした/);
});
test('enrollment errors distinguish missing resident-key and user-verification support',()=>{
 assert.match(passkeyErrorMessage(Object.assign(new Error(),{code:'ERROR_AUTHENTICATOR_MISSING_DISCOVERABLE_CREDENTIAL_SUPPORT'}))!,/パスキーの保存/);
 assert.match(passkeyErrorMessage(Object.assign(new Error(),{code:'ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT'}))!,/画面ロック/);
 assert.equal(passkeyErrorMessage(new Error('DB failed')),null);
});
