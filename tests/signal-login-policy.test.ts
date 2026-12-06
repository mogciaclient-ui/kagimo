import test from 'node:test';
import assert from 'node:assert/strict';
import {signalLoginAllowed} from '../src/lib/signal-login-policy';
test('production Signal pilot denies unlisted identities and empty configuration',()=>{
 assert.equal(signalLoginAllowed('pilot',{NODE_ENV:'production'}),false);
 assert.equal(signalLoginAllowed('pilot',{NODE_ENV:'production',SIGNAL_LOGIN_ALLOWED_SUBJECTS:'pilot'}),true);
 assert.equal(signalLoginAllowed('other',{NODE_ENV:'production',SIGNAL_LOGIN_ALLOWED_SUBJECTS:'pilot'}),false);
 assert.equal(signalLoginAllowed('pilot-more',{NODE_ENV:'production',SIGNAL_LOGIN_ALLOWED_SUBJECTS:'pilot'}),false);
});
