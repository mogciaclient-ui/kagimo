import {test,expect} from '@playwright/test';
const base='http://localhost:43827',headers={origin:base,cookie:'kg_staff=e2e-staff-1'};
test('owner creates a company without any client identity and invites a client later',async({page,context,request})=>{
 await context.addCookies([{name:'kg_staff',value:'e2e-staff-1',url:base}]);
 await page.goto('/staff');await page.getByRole('button',{name:'会社を追加 ＋'}).click();
 const dialog=page.getByRole('dialog');await dialog.getByLabel('会社名',{exact:true}).fill('ZZ New customer company');await expect(dialog.getByLabel('管理者のメール')).toHaveCount(0);
 await dialog.getByRole('button',{name:'会社を登録',exact:true}).click();
 await expect(page.getByRole('heading',{name:'ZZ New customer company',exact:true})).toBeVisible();
 await expect(page.getByText('会社を登録しました。契約とSignal.の作業場所を設定すると、運営アカウントで利用できます。クライアントは必要なときに招待してください。')).toBeVisible();
 const orgs=await (await request.get('/api/staff/organizations',{headers})).json(),org=orgs.find((o:{name:string})=>o.name==='ZZ New customer company');
 const detail=await (await request.get(`/api/staff/organizations/${org.id}`,{headers})).json();expect(detail.members).toHaveLength(0);expect(detail.invitations).toHaveLength(0);
 const accounts=await (await request.get(`/api/staff/customers?organizationId=${org.id}`,{headers})).json();expect(accounts.customers).toHaveLength(0);
 // The one-click issuance action carries the reserved email and role, without retyping.
 await page.route('**/api/staff/signal-workspaces?*',route=>route.fulfill({json:{enabled:true,operatorAccessEnabled:true,organizationId:org.id,current:{id:'22222222-2222-4222-8222-222222222222',name:'Connected workspace'},items:[],nextCursor:null}}));
 await page.route('**/api/staff/customers?*',async route=>{const response=await route.fetch();await route.fulfill({json:{...await response.json(),enabled:true}});});
 await page.route('**/api/staff/customers/invite',async route=>{const body=route.request().postDataJSON();expect(body.email).toBe('new-company-admin@example.invalid');expect(body.role).toBe('viewer');expect(body.organizationId).toBe(org.id);await route.fulfill({status:201,json:{signalReady:true,registered:false,mailSent:true}});});
 await page.reload();await page.getByRole('button',{name:'ZZ New customer company',exact:true}).click();await expect(page.getByRole('link',{name:'運営アカウントでSignal.を開く'})).toHaveAttribute('href','https://signal-tool.com/api/kagimo/start');
 const form=page.locator('form').filter({has:page.getByRole('heading',{name:'利用者を招待'})});await form.getByLabel('名前',{exact:true}).fill('後日の担当者');await form.getByLabel('メールアドレス',{exact:true}).fill('new-company-admin@example.invalid');await form.getByRole('button',{name:'アカウントを発行して招待'}).click();
 await expect(page.getByText('Signal.アカウントを発行し、招待メールを送信しました')).toBeVisible();
});

test('the company-to-Signal invitation registers a real passkey on the same reserved identity',async({page,context,request})=>{
 const orgs=await (await request.get('/api/staff/organizations',{headers})).json(),org=orgs.find((o:{name:string})=>o.name==='ZZ Same-email fixture');
 const before=await (await request.get(`/api/staff/customers?organizationId=${org.id}`,{headers})).json(),person=before.customers[0];expect(person.registered).toBe(false);expect(person.role).toBe('owner');
 const cdp=await context.newCDPSession(page);await cdp.send('WebAuthn.enable');await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
 await page.goto('/invite#token=e2e-same-email-administrator');
 await page.getByRole('button',{name:'スマホを使えない場合（このPCかセキュリティキーで登録）'}).click();await page.getByRole('button',{name:'この端末を登録',exact:true}).click();await expect(page.getByRole('heading',{name:'登録できました'})).toBeVisible();
 const after=await (await request.get(`/api/staff/customers?organizationId=${org.id}`,{headers})).json();expect(after.customers).toHaveLength(1);expect(after.customers[0].id).toBe(person.id);expect(after.customers[0].email).toBe('same-email-admin@example.invalid');expect(after.customers[0].registered).toBe(true);expect(after.customers[0].role).toBe('owner');
 expect((await context.request.get('/api/staff/me')).status()).toBe(401);
});
