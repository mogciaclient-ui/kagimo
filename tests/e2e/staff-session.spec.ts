import {test,expect} from '@playwright/test';
const base='http://localhost:43827';

test('fresh account authentication enters staff without another passkey and preserves authentication time',async({playwright,page,context,request})=>{
 expect((await request.post('/api/login/staff',{headers:{Origin:base},data:{}})).status()).toBe(401);
 const fresh=await playwright.request.newContext({baseURL:base,extraHTTPHeaders:{cookie:'kg_session=e2e-main-fresh',Origin:base}});
 const stale=await playwright.request.newContext({baseURL:base,extraHTTPHeaders:{cookie:'kg_session=e2e-main-stale',Origin:base}});
 try{
  expect((await fresh.post('/api/login/staff',{headers:{Origin:'https://untrusted.example'},data:{}})).status()).toBe(403);
  expect((await stale.post('/api/login/staff',{data:{}})).status()).toBe(401);
  let passkeyCalls=0;page.on('request',r=>{if(r.url().endsWith('/api/login/options'))passkeyCalls++;});
  await context.addCookies([{name:'kg_session',value:'e2e-main-fresh',url:base}]);
  await page.goto('/login?intent=staff');await expect(page).toHaveURL(/\/staff\/contracts$/);
  await expect(page.getByRole('button',{name:'会社を追加 ＋'})).toBeVisible();expect(passkeyCalls).toBe(0);
  const me=await page.request.get('/api/staff/me');expect(me.status()).toBe(200);
  const age=Date.now()-Date.parse((await me.json()).authAt);expect(age).toBeGreaterThan(110000);expect(age).toBeLessThan(600000);
 }finally{await fresh.dispose();await stale.dispose();}
});

test('staff passkey verification also establishes the permitted account session',async({page,context})=>{
 const cdp=await context.newCDPSession(page);await cdp.send('WebAuthn.enable');
 const {authenticatorId}=await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
 await page.goto('/invite#token=e2e-direct-staff-registration');
 await page.getByRole('button',{name:'スマホを使えない場合（このPCかセキュリティキーで登録）'}).click();
 await page.getByRole('button',{name:'この端末を登録',exact:true}).click();await expect(page.getByRole('heading',{name:'登録できました'})).toBeVisible();
 await context.clearCookies();await page.goto('/login?intent=staff');
 await page.getByRole('button',{name:'パスキーでログイン'}).click();await expect(page).toHaveURL(/\/staff\/contracts$/);
 expect((await page.request.get('/api/me')).status()).toBe(200);
 await cdp.send('WebAuthn.removeVirtualAuthenticator',{authenticatorId});
 await page.goto('/account');await expect(page).toHaveURL(/\/staff\/account$/);await expect(page.getByRole('heading',{name:'社員2',exact:true})).toBeVisible();
});
