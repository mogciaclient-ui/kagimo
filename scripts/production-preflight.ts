import {productionReadiness} from '../src/lib/production-readiness';
const checks=productionReadiness(process.env);
for(const check of checks)console.log(`${check.ok?'OK':'MISSING'} ${check.name}: ${check.requirement}`);
console.log('設定値・秘密値は出力していません。DB接続・DNS・メール送信・クラウドの変更は行いません。');
console.log('形式がOKでも、ドメイン所有・鍵の保管・送信ドメイン認証・実接続の成功を保証するものではありません。');
process.exitCode=checks.every(check=>check.ok)?0:1;
