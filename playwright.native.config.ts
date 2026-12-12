import base from './playwright.config';
import {defineConfig} from '@playwright/test';
const web=base.webServer as any;
export default defineConfig({...base,testDir:'./tests/native-e2e',timeout:90000,webServer:{...web,command:'node --import tsx tests/seed-native.ts && npm run dev',env:{...web.env,SIGNAL_REDIRECT_URI:'http://localhost:44000/api/kagimo/callback',UPMO_OIDC_ENABLED:'1',UPMO_CLIENT_ID:'upmo',UPMO_REDIRECT_URI:'http://localhost:44001/api/auth/callback',MILQA_OIDC_ENABLED:'1',MILQA_CLIENT_ID:'milqa',MILQA_REDIRECT_URI:'http://localhost:44002/api/auth/callback'}}});
