import {test,expect,type APIRequestContext} from '@playwright/test';
const base='http://localhost:43827';
async function staff(playwright:{request:{newContext:(options:object)=>Promise<APIRequestContext>}},token:string){return playwright.request.newContext({baseURL:base,extraHTTPHeaders:{Origin:base,cookie:`kg_staff=${token}`}});}
test('scoped manager/support/viewer cannot read or change another product or its audit',async({playwright})=>{
 const owner=await staff(playwright,'e2e-staff-1');const all=await (await owner.get('/api/staff/organizations')).json();const company=all.find((o:{name:string})=>o.name==='権限テスト会社'),hidden=all.find((o:{name:string})=>o.name==='担当外の会社');
 const privateProspect=all.find((o:{name:string})=>o.name==='作成者でも担当外の会社');
 const complete=await (await owner.get(`/api/staff/organizations/${company.id}`)).json();const other=complete.subscriptions.find((s:{product_id:string})=>s.product_id==='fixture-other');
 for(const token of ['e2e-staff-4','e2e-staff-5','e2e-staff-6']){
  const client=await staff(playwright,token);const companies=await (await client.get('/api/staff/organizations')).json();expect(companies.some((o:{id:string})=>o.id===hidden.id||o.id===privateProspect.id)).toBeFalsy();expect(companies.find((o:{id:string})=>o.id===company.id).subscriptions).toHaveLength(1);
  expect((await client.get(`/api/staff/organizations/${hidden.id}`)).status()).toBe(404);expect((await client.get(`/api/staff/organizations/${privateProspect.id}`)).status()).toBe(404);
  const detail=await (await client.get(`/api/staff/organizations/${company.id}`)).json();expect(detail.subscriptions).toHaveLength(1);expect(JSON.stringify(detail)).not.toContain('out-of-scope-marker');
  expect(await (await client.get('/api/staff/audit')).text()).not.toContain('out-of-scope-marker');
  expect((await client.get('/api/staff/staff')).status()).toBe(403);
  expect((await client.post('/api/staff/subscription-state',{data:{id:other.id,status:'suspended',reason:'forbidden',revision:other.revision}})).status()).toBe(403);
  expect((await client.post('/api/staff/plans',{data:{productId:'signal'}})).status()).toBe(403);await client.dispose();
 }
 const manager=await staff(playwright,'e2e-staff-4'),support=await staff(playwright,'e2e-staff-5');
 const own=complete.subscriptions.find((s:{product_id:string})=>s.product_id==='signal');
 expect((await manager.post('/api/staff/subscription-state',{data:{id:own.id,status:'suspended',reason:'停止テスト',revision:own.revision}})).status()).toBe(200);
 expect((await support.post(`/api/staff/organizations/${company.id}`,{data:{name:'forbidden'}})).status()).toBe(403);
 expect((await support.post('/api/staff/invite-admin',{data:{organizationId:company.id,email:'admin-step2@example.com'}})).status()).toBe(503); // Authorized; live mail credentials are intentionally absent.
 expect((await support.post('/api/staff/invite-admin',{data:{organizationId:hidden.id,email:'admin-step2@example.com'}})).status()).toBe(404);
 await owner.dispose();await manager.dispose();await support.dispose();
});
test('owner manages plans and scope changes take effect on the next API request',async({playwright,page,context})=>{
 const owner=await staff(playwright,'e2e-staff-1');
 const created=await owner.post('/api/staff/plans',{data:{productId:'signal',name:'テスト用スタンダード',defaultLimits:{sns_accounts:5},isActive:true}});expect(created.status()).toBe(200);
 const plans=await (await owner.get('/api/staff/plans')).json();const plan=plans.find((p:{name:string})=>p.name==='テスト用スタンダード');
 await context.addCookies([{name:'kg_staff',value:'e2e-staff-1',url:base}]);await page.goto('/staff/products/signal');await page.getByRole('button',{name:'プラン',exact:true}).click();await expect(page.getByRole('heading',{name:'テスト用スタンダード'})).toBeVisible();
 await page.locator('section').filter({has:page.getByRole('heading',{name:'テスト用スタンダード',exact:true})}).getByRole('button',{name:'プランを変更',exact:true}).click();await page.getByLabel('プラン名').fill('テスト用プラン改定');await page.getByRole('button',{name:'プランを保存',exact:true}).click();await expect(page.getByRole('heading',{name:'テスト用プラン改定'})).toBeVisible();
 expect((await owner.post('/api/staff/plans',{data:{id:plan.id,revision:plan.revision,productId:'signal',name:'古い変更',defaultLimits:{sns_accounts:8},isActive:true}})).status()).toBe(409);
 const employees=await (await owner.get('/api/staff/staff')).json(),viewer=employees.find((e:{email:string})=>e.email==='staff6@example.com');
 expect((await owner.post('/api/staff/staff',{data:{userId:viewer.user_id,role:'viewer',status:'active',products:['fixture-other']}})).status()).toBe(200);
 const scoped=await staff(playwright,'e2e-staff-6');expect((await scoped.get('/api/staff/catalog')).status()).toBe(401);
 await context.clearCookies();await context.addCookies([{name:'kg_session',value:'e2e-scoped-main-fresh-6',url:base}]);
 await page.goto('/login?intent=staff');await expect(page).toHaveURL(/\/staff\/contracts$/);
 const catalog=await (await page.request.get('/api/staff/catalog')).json();expect(catalog.products.map((p:{id:string})=>p.id)).toEqual(['fixture-other']);expect(catalog.plans).toHaveLength(0);
 await scoped.dispose();await owner.dispose();
});
test('manager can authenticate with a real passkey while employee and plan settings stay hidden',async({page,context})=>{
 const cdp=await context.newCDPSession(page);await cdp.send('WebAuthn.enable');await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
 await page.goto('/invite#token=e2e-manager-registration');await page.getByRole('button',{name:'スマホを使えない場合（このPCかセキュリティキーで登録）'}).click();await page.getByRole('button',{name:'この端末を登録',exact:true}).click();await expect(page.getByRole('heading',{name:'登録できました'})).toBeVisible();
 await page.goto('/login?intent=staff');await expect(page).toHaveURL(/\/staff\/contracts$/);await expect(page.getByRole('button',{name:'会社を追加 ＋'})).toBeVisible();await expect(page.getByRole('button',{name:'MOGCIAの社員',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'プランの設定',exact:true})).toHaveCount(0);
});
test('plan defaults are editable per company and retirement leaves existing contracts unchanged',async({playwright,page,context})=>{
 const owner=await staff(playwright,'e2e-staff-1');await owner.post('/api/staff/plans',{data:{productId:'signal',name:'初期値テスト',defaultLimits:{sns_accounts:7},isActive:true}});
 const plan=(await (await owner.get('/api/staff/plans')).json()).find((p:{name:string})=>p.name==='初期値テスト');
 const company=(await (await owner.get('/api/staff/organizations?q=権限テスト会社')).json())[0];
 await context.addCookies([{name:'kg_staff',value:'e2e-staff-1',url:base}]);await page.goto('/staff');await page.getByRole('button',{name:'権限テスト会社',exact:true}).click();
 const card=page.locator('.staff-contracts .panel').filter({has:page.getByRole('heading',{name:'Signal.',exact:true})});await card.getByRole('button',{name:'契約を変更'}).click();await page.getByRole('combobox',{name:'プラン',exact:true}).selectOption(plan.id);await expect(page.getByLabel('SNSアカウント（個）',{exact:true})).toHaveValue('7');await page.getByLabel('SNSアカウント（個）',{exact:true}).fill('4');await page.getByRole('button',{name:'契約を保存',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
 expect((await owner.post('/api/staff/plans',{data:{id:plan.id,revision:plan.revision,productId:'signal',name:'初期値テスト',defaultLimits:{sns_accounts:9},isActive:false}})).status()).toBe(200);
 const detail=await (await owner.get(`/api/staff/organizations/${company.id}`)).json(),sub=detail.subscriptions.find((s:{product_id:string})=>s.product_id==='signal');expect(sub.entitlements[0].limit).toBe(4);
 expect((await owner.post('/api/staff/subscriptions',{data:{id:sub.id,revision:sub.revision,organizationId:company.id,productId:'signal',planId:plan.id,startsOn:sub.starts_on,endsOn:'',limits:{sns_accounts:4},note:'既存契約を維持'}})).status()).toBe(200);
 expect((await owner.post('/api/staff/subscriptions',{data:{organizationId:company.id,productId:'signal',planId:plan.id,startsOn:sub.starts_on,endsOn:'',limits:{sns_accounts:9}}})).status()).toBe(400);
 const after=await (await owner.get(`/api/staff/organizations/${company.id}`)).json(),current=after.subscriptions.find((s:{product_id:string})=>s.product_id==='signal');const stale=await staff(playwright,'e2e-staff-stale');
 const narrowed=await stale.post('/api/staff/subscriptions',{data:{id:current.id,revision:current.revision,organizationId:company.id,productId:'signal',planId:plan.id,startsOn:current.starts_on,endsOn:'2026-01-02',limits:{sns_accounts:4}}});expect(narrowed.status()).toBe(403);expect((await narrowed.json()).code).toBe('STAFF_REAUTH_REQUIRED');await stale.dispose();await owner.dispose();
});
test('owner edits employee roles and product assignments from the screen',async({page,context,playwright})=>{
 await context.addCookies([{name:'kg_staff',value:'e2e-staff-1',url:base}]);await page.goto('/staff');await page.getByRole('button',{name:'MOGCIAの社員',exact:true}).click();
 const form=page.locator('form').filter({has:page.getByRole('heading',{name:'担当社員7',exact:true})});await form.getByRole('combobox',{name:'権限',exact:true}).selectOption('support');await form.getByLabel('他プロダクト（テスト）',{exact:true}).uncheck();await form.getByLabel('Signal.',{exact:true}).check();await form.getByRole('button',{name:'変更する',exact:true}).click();await expect(page.getByRole('status').filter({hasText:'社員の設定を保存しました'})).toBeVisible();
 const owner=await staff(playwright,'e2e-staff-1');const employee=(await (await owner.get('/api/staff/staff')).json()).find((e:{email:string})=>e.email==='staff7@example.com');expect(employee.role).toBe('support');expect(employee.products).toEqual(['signal']);await owner.dispose();
});
