import {defineConfig} from '@playwright/test';
import {generateKeyPairSync,randomBytes} from 'node:crypto';
const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
export default defineConfig({
 testDir:'./tests/e2e',workers:1,timeout:60_000,expect:{timeout:15_000},
 use:{baseURL:'http://localhost:43827',headless:true,viewport:{width:1440,height:1000},trace:'retain-on-failure',launchOptions:{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}},
 webServer:{command:'node --import tsx tests/seed.ts && npm run dev',url:'http://localhost:43827/api/health',reuseExistingServer:false,timeout:60_000,
 env:{SIGNAL_OPERATOR_ACCESS_ENABLED:'1',SIGNAL_MANAGEMENT_ENABLED:'0',LOCAL_DATABASE:'embedded',LOCAL_DATABASE_PATH:'.local/e2e-db',APP_ORIGIN:'http://localhost:43827',RP_ID:'localhost',PORT:'43827',OIDC_COOKIE_KEYS:randomBytes(48).toString('hex'),
 OIDC_JWKS:JSON.stringify({keys:[{...privateKey.export({format:'jwk'}),kid:'e2e-key',use:'sig',alg:'RS256'}]}),SIGNAL_CLIENT_ID:'signal',SIGNAL_REDIRECT_URI:'http://localhost:4000/auth/callback'}},
});
