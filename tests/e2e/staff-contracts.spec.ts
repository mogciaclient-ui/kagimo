import {test,expect,type APIRequestContext} from '@playwright/test';
const base='http://localhost:43827';
async function productToken(request:APIRequestContext,client='signal-contract-test',secret='e2e-signal-client-secret'){
 const response=await request.post('/api/v1/token',{headers:{authorization:`Basic ${Buffer.from(`${client}:${secret}`).toString('base64')}`},form:{grant_type:'client_credentials'}});expect(response.status()).toBe(200);return (await response.json()).access_token;
}
test('staff identities, viewer permissions, session deadlines, and CSRF fail closed',async({playwright,request,page})=>{
 expect((await request.get('/api/staff/organizations')).status()).toBe(401);
 for(const token of ['e2e-staff-3','e2e-staff-idle','e2e-staff-absolute']){
  const context=await playwright.request.newContext({baseURL:base,extraHTTPHeaders:{cookie:`kg_staff=${token}`}});expect((await context.get('/api/staff/organizations')).status()).toBe(401);await context.dispose();
 }
 const viewer=await playwright.request.newContext({baseURL:base,extraHTTPHeaders:{cookie:'kg_staff=e2e-staff-logout',Origin:base}});
 expect((await viewer.get('/api/staff/organizations')).status()).toBe(200);
 expect((await viewer.post('/api/staff/organizations',{data:{name:'forbidden'}})).status()).toBe(403);
 expect((await viewer.post('/api/staff/logout',{data:{}})).status()).toBe(200);await viewer.dispose();
 const owner=await playwright.request.newContext({baseURL:base,extraHTTPHeaders:{cookie:'kg_staff=e2e-staff-1',Origin:'https://untrusted.example'}});
 expect((await owner.post('/api/staff/subscriptions',{data:{}})).status()).toBe(403);await owner.dispose();
 await page.goto('/staff');await expect(page.getByRole('heading',{name:'MOGCIAの管理画面'})).toBeVisible();await expect(page.getByRole('button',{name:'会社を追加 ＋'})).toHaveCount(0);
});
test('owner manages audited contracts; usage stays product-scoped and cannot move backwards',async({playwright,request,page,context})=>{
 const owner=await playwright.request.newContext({baseURL:base,extraHTTPHeaders:{cookie:'kg_staff=e2e-staff-1',Origin:base}});
 const org=(await (await owner.get('/api/staff/organizations?q=MOGCIA')).json())[0];
 let detail=await (await owner.get(`/api/staff/organizations/${org.id}`)).json();let sub=detail.subscriptions.find((s:{product_id:string})=>s.product_id==='signal');
 const token=await productToken(request),other=await productToken(request,'roomly-contract-test','e2e-roomly-client-secret');
 expect((await request.get(`/api/v1/organizations/${org.id}/subscriptions/signal`,{headers:{authorization:`Bearer ${other}`}})).status()).toBe(403);
 const reportedAt=new Date().toISOString();
 expect((await request.post('/api/v1/usage',{headers:{authorization:`Bearer ${token}`},data:{organization_id:org.id,product_id:'signal',reported_at:reportedAt,values:{sns_accounts:3}}})).status()).toBe(200);
 await request.post('/api/v1/usage',{headers:{authorization:`Bearer ${token}`},data:{organization_id:org.id,product_id:'signal',reported_at:new Date(Date.now()-60000).toISOString(),values:{sns_accounts:1}}});
 const edit={id:sub.id,organizationId:org.id,productId:'signal',startsOn:'2026-01-01',endsOn:'',limits:{sns_accounts:2},revision:sub.revision};
 expect((await owner.post('/api/staff/subscriptions',{data:edit})).status()).toBe(409);
 const stale=await playwright.request.newContext({baseURL:base,extraHTTPHeaders:{cookie:'kg_staff=e2e-staff-stale',Origin:base}});
 const rejected=await stale.post('/api/staff/subscriptions',{data:{...edit,confirmBelowUsage:true}});expect(rejected.status()).toBe(403);expect((await rejected.json()).code).toBe('STAFF_REAUTH_REQUIRED');await stale.dispose();
 const saved=await owner.post('/api/staff/subscriptions',{data:{...edit,confirmBelowUsage:true}});expect(saved.status()).toBe(200);sub=await saved.json();expect(sub.starts_on).toBe('2026-01-01');
 detail=await (await owner.get(`/api/staff/organizations/${org.id}`)).json();expect(Number(detail.subscriptions[0].entitlements[0].usage)).toBe(3);
 expect((await owner.post('/api/staff/subscriptions',{data:{...edit,confirmBelowUsage:true}})).status()).toBe(409);
 await page.route('**/api/staff/products/signal/usage?*',route=>route.fulfill({json:{values:{sns_accounts:3},asOf:new Date().toISOString()}}));
 await context.addCookies([{name:'kg_staff',value:'e2e-staff-1',url:base}]);await page.setViewportSize({width:390,height:844});await page.goto('/staff');await page.getByRole('button',{name:'MOGCIA',exact:true}).click();await expect(page.getByRole('progressbar',{name:'SNSアカウント',exact:true})).toHaveAttribute('aria-valuenow','100');await expect(page.getByText('SNSアカウント 3 / 2',{exact:true})).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();await page.screenshot({path:'tmp/pdfs/staff-contracts-mobile.png',fullPage:true});
 for(const status of ['suspended','active']){
  const response=await owner.post('/api/staff/subscription-state',{data:{id:sub.id,status,reason:'テスト',revision:sub.revision}});expect(response.status()).toBe(200);sub.revision++;
  const contract=await (await request.get(`/api/v1/organizations/${org.id}/subscriptions/signal`,{headers:{authorization:`Bearer ${token}`}})).json();expect(contract.can_login).toBe(status==='active');
 }
 expect((await owner.post('/api/staff/subscription-state',{data:{id:sub.id,status:'ended',reason:'解約',revision:sub.revision}})).status()).toBe(403);
 const audit=await (await owner.get(`/api/staff/audit?organization=${org.id}`)).json();expect(audit.some((a:{before_value:unknown;after_value:unknown})=>a.before_value&&a.after_value)).toBeTruthy();
 await owner.dispose();
});
test('registered staff passkey exchanges once into a separate admin session',async({page,context})=>{
 let exchangeToken='';page.on('request',request=>{if(request.url().endsWith('/api/staff/exchange'))exchangeToken=request.postDataJSON().token;});
 const cdp=await context.newCDPSession(page);await cdp.send('WebAuthn.enable');await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
 await page.goto('/invite#token=e2e-staff-registration');await page.getByRole('button',{name:'スマホを使えない場合（このPCかセキュリティキーで登録）'}).click();await page.getByRole('button',{name:'この端末を登録',exact:true}).click();await expect(page.getByRole('heading',{name:'登録できました'})).toBeVisible();
 await page.goto('/login?intent=staff');await expect(page).toHaveURL(/\/staff\/contracts$/);await expect(page.getByRole('button',{name:'会社を追加 ＋'})).toBeVisible();
 expect(exchangeToken).toBeTruthy();expect((await page.request.post('/api/staff/exchange',{headers:{Origin:base},data:{token:exchangeToken}})).status()).toBe(401);
 const cookies=await context.cookies();expect(cookies.some(c=>c.name==='kg_staff'&&c.httpOnly)).toBeTruthy();
});
