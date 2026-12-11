import {test,expect} from '@playwright/test';
import {signalFixture} from '../fixtures/signal-management';
const base='http://localhost:43827';

test('Signal proxy uses staff scope and local company authorization before creating any token',async({playwright,request})=>{
 expect((await request.post('/api/staff/signal/organizations',{headers:{Origin:base},data:{organizationIds:[]}})).status()).toBe(401);
 const owner=await playwright.request.newContext({baseURL:base,extraHTTPHeaders:{cookie:'kg_staff=e2e-staff-1',Origin:base}});
 const other=await playwright.request.newContext({baseURL:base,extraHTTPHeaders:{cookie:'kg_staff=e2e-staff-7',Origin:base}});
 const viewer=await playwright.request.newContext({baseURL:base,extraHTTPHeaders:{cookie:'kg_staff=e2e-staff-6',Origin:base}});
 try{
  const orgs=await (await owner.get('/api/staff/organizations')).json(),org=orgs.find((o:{name:string})=>o.name==='MOGCIA');
  const hidden=orgs.find((o:{name:string})=>o.name==='担当外の会社');
  expect((await other.post('/api/staff/signal/organizations',{data:{organizationIds:[org.id]}})).status()).toBe(403);
  expect((await viewer.get(`/api/staff/signal/organizations/${hidden.id}`)).status()).toBe(404);
  expect((await owner.get('/api/staff/signal/organizations/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')).status()).toBe(404);
  expect((await owner.post('/api/staff/signal/organizations',{data:{organizationIds:[org.id],actor_subject:'impersonation'}})).status()).toBe(400);
  expect((await owner.post('/api/staff/signal/organizations',{headers:{Origin:'https://untrusted.example'},data:{organizationIds:[org.id]}})).status()).toBe(403);
  expect((await owner.get('/api/staff/signal/organizations')).status()).toBe(405);
  const response=await owner.post('/api/staff/signal/organizations',{data:{organizationIds:[org.id]}});expect(response.status()).toBe(200);expect((await response.json()).status).toBe('disabled');
  const audit=await (await owner.get('/api/staff/audit')).json();expect(audit.some((a:{action:string;after_value:{status:string}})=>a.action==='staff.signal_viewed'&&a.after_value.status==='disabled')).toBe(true);
 }finally{await owner.dispose();await other.dispose();await viewer.dispose();}
});

test('product company tab renders Signal data without treating unavailable values as zero',async({page,context,request})=>{
 const orgs=await (await request.get('/api/staff/organizations',{headers:{cookie:'kg_staff=e2e-staff-1'}})).json();const org=orgs.find((o:{name:string})=>o.name==='MOGCIA');
 await context.addCookies([{name:'kg_staff',value:'e2e-staff-1',url:base}]);
 await page.route('**/api/staff/signal/organizations',async route=>{await route.fulfill({json:{status:'ready',items:[signalFixture(org.id)],asOf:'2026-12-06T05:00:00Z',requestIds:['list-check']}});});
 let failed=false;
 await page.route(`**/api/staff/signal/organizations/${org.id}`,async route=>{await route.fulfill({json:{status:failed?'unavailable':'ready',items:failed?[]:[signalFixture(org.id)],asOf:failed?null:'2026-12-06T05:00:00Z',requestIds:['detail-check']}});});
 await page.goto('/staff/products/signal');await page.getByRole('button',{name:'契約中の会社',exact:true}).click();
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.locator('summary').filter({hasText:'MOGCIA'}).click();
 const detail=page.getByRole('region',{name:'Signal. の状況'});
 await expect(detail.getByRole('heading',{name:'運用チーム',exact:true})).toBeVisible();await expect(detail.getByText('担当A',{exact:true})).toBeVisible();
 await expect(detail.getByText('未確認',{exact:true})).toBeVisible();await expect(detail.getByText('未取得',{exact:true})).toBeVisible();
 await expect(detail.getByText('公開失敗 1件')).toBeVisible();await expect(detail.getByText('予約なし',{exact:true})).toBeVisible();
 await expect(detail.getByText(/請求額ではありません/)).toBeVisible();
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 failed=true;await detail.getByRole('button',{name:'再取得'}).click();await expect(detail.getByText('Signalの情報を取得できません 時間をおいて確認してください')).toBeVisible();
 await expect(detail.getByRole('heading',{name:'運用チーム',exact:true})).toHaveCount(0);await expect(page.getByRole('heading',{name:'Signal.',exact:true}).first()).toBeVisible();
});
