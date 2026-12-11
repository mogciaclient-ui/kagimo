import base from './playwright.config';
import {defineConfig} from '@playwright/test';
const web=base.webServer as any;
export default defineConfig({...base,testDir:'./tests/upmo-e2e',testMatch:'**/upmo-login.spec.ts',webServer:{...web,command:'node --import tsx tests/seed-upmo.ts && npm run dev',env:{...web.env,UPMO_OIDC_ENABLED:'1',UPMO_CLIENT_ID:'upmo',UPMO_REDIRECT_URI:'http://localhost:4001/api/auth/callback'}}});
