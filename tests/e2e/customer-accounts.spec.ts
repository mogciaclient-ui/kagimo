import {test,expect} from '@playwright/test';
const base='http://localhost:43827';
test('customer accounts are owner-only and stay disabled before the Signal customer API is enabled',async({page,context,request})=>{
 const headers={origin:base,cookie:'kg_staff=e2e-staff-1'};
 const orgs=await (await request.get('/api/staff/organizations',{headers})).json(),organization=orgs.find((o:{name:string})=>o.name==='MOGCIA');
 expect((await request.get(`/api/staff/customers?organizationId=${organization.id}`,{headers:{cookie:'kg_staff=e2e-staff-2'}})).status()).toBe(403);
 expect((await request.post('/api/staff/customers/invite',{headers,data:{organizationId:organization.id,name:'Customer',email:'customer@example.invalid',role:'viewer'}})).status()).toBe(503);
 await context.addCookies([{name:'kg_staff',value:'e2e-staff-1',url:base}]);
 await page.goto('/staff');await page.getByRole('button',{name:'MOGCIA',exact:true}).click();
 await expect(page.getByRole('heading',{name:'お客さまのSignal.アカウント'})).toBeVisible();
 await expect(page.getByRole('button',{name:'アカウントを発行して招待'})).toBeDisabled();
 await expect(page.getByText('アカウント発行は接続準備中です。Signal.側の顧客向けAPIの接続完了後に利用できます。')).toBeVisible();
});

test('customer form sends the selected company and company role, with distinct pending and successful results',async({page,context})=>{
 await context.addCookies([{name:'kg_staff',value:'e2e-staff-1',url:base}]);
 let attempt=0;
 await page.route('**/api/staff/customers?*',route=>route.fulfill({json:{enabled:true,customers:[]}}));
 await page.route('**/api/staff/customers/invite',async route=>{
  const body=route.request().postDataJSON();expect(body.name).toBe('田中');expect(body.email).toBe('tanaka@example.invalid');expect(body.role).toBe('approver');expect(body.organizationId).toMatch(/^[a-f\d-]{36}$/);expect(body.signalAdmin).toBeUndefined();
  attempt++;await route.fulfill({status:201,json:{signalReady:attempt>1}});
 });
 await page.goto('/staff');await page.getByRole('button',{name:'MOGCIA',exact:true}).click();
 const form=page.locator('form').filter({has:page.getByRole('heading',{name:'利用者を招待'})});
 await form.getByLabel('名前',{exact:true}).fill('田中');await form.getByLabel('メールアドレス',{exact:true}).fill('tanaka@example.invalid');await form.getByLabel('この会社のSignal.での権限').selectOption('approver');
 await form.getByRole('button',{name:'アカウントを発行して招待'}).click();
 await expect(page.getByText(/招待メールはまだ送っていません/)).toBeVisible();
 await form.getByRole('button',{name:'アカウントを発行して招待'}).click();
 await expect(page.getByText('Signal.アカウントを発行し、招待メールを送信しました')).toBeVisible();
});
