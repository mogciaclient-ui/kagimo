import {test,expect} from '@playwright/test';
const base='http://localhost:43827';
test('replacement phone registers through the recovery invitation with the same staff identity and cannot reuse the invitation',async({browser,request})=>{
 const headers={origin:base,cookie:'kg_staff=e2e-staff-1'};
 const roster=await (await request.get('/api/staff/onboarding',{headers})).json();
 const before=roster.employees.find((p:any)=>p.email==='recovered@example.invalid');
 expect(before.registered).toBe(false);expect(before.role).toBe('manager');
 const phone=await browser.newContext({userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'});
 try{
  const page=await phone.newPage(),cdp=await phone.newCDPSession(page);
  await cdp.send('WebAuthn.enable');await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
  await page.goto('/invite#token=e2e-recovery-invitation');
  await page.getByRole('button',{name:'この端末を登録',exact:true}).click();
  await expect(page.getByRole('heading',{name:'登録できました'})).toBeVisible();
  await page.getByRole('link',{name:'マイページへ'}).click();
  await page.getByRole('link',{name:'パスキーで本人確認',exact:true}).click();
  await expect(page.getByRole('button',{name:'会社を追加 ＋'})).toBeVisible();
  await page.getByRole('button',{name:'自分の端末と履歴',exact:true}).click();
  await expect(page.getByRole('heading',{name:'復旧テスト社員',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'機種変更・スマホをなくしたとき'})).toBeVisible();
  const after=await (await request.get('/api/staff/onboarding',{headers})).json();
  const restored=after.employees.find((p:any)=>p.user_id===before.user_id);
  expect(restored.registered).toBe(true);expect(restored.role).toBe('manager');expect(restored.products).toEqual(['signal']);
  expect((await phone.request.post('/api/invitation/info',{headers:{origin:base},data:{token:'e2e-recovery-invitation'}})).status()).toBe(410);
 }finally{await phone.close();}
});
test('staff recovery requires fresh owner, identity verification, and revokes sessions even if mail fails',async({request,page,context})=>{
 const headers={origin:base,cookie:'kg_staff=e2e-staff-1'};
 const roster=await (await request.get('/api/staff/onboarding',{headers})).json();
 const target=roster.employees.find((p:any)=>p.email==='lost-phone@example.invalid'),owner=roster.employees.find((p:any)=>p.email==='staff1@example.com');
 const body={userId:target.user_id,organizationId:target.organizations[0].id,reason:'Verified by telephone',identityVerified:true};
 expect((await request.post('/api/staff/onboarding/recovery',{headers:{...headers,cookie:'kg_staff=e2e-staff-2'},data:body})).status()).toBe(403);
 expect((await request.post('/api/staff/onboarding/recovery',{headers:{...headers,cookie:'kg_staff=e2e-staff-stale'},data:body})).status()).toBe(403);
 expect((await request.post('/api/staff/onboarding/recovery',{headers,data:{...body,userId:owner.user_id}})).status()).toBe(403);
 expect((await request.post('/api/staff/onboarding/recovery',{headers,data:{...body,identityVerified:false}})).status()).toBe(400);
 await context.addCookies([{name:'kg_staff',value:'e2e-staff-1',url:base}]);
 await page.goto('/staff');await page.getByRole('button',{name:'MOGCIAの社員',exact:true}).click();
 const panel=page.locator('section').filter({has:page.getByRole('heading',{name:'紛失操作テスト社員の登録とSignal',exact:true})});
 await panel.getByRole('button',{name:'スマホ紛失・鍵の復旧'}).click();
 await panel.getByLabel('復旧理由・本人を確認した方法').fill('Verified by telephone');
 await panel.getByLabel('本人を確認し、古い鍵とログイン状態の停止を確認しました').check();
 await panel.getByRole('button',{name:'古い鍵を停止して復旧メールを送る'}).click();
 await expect(panel.getByRole('alert')).toContainText('古い鍵とkagimoのログイン状態を停止しました');
 expect((await request.get('/api/staff/onboarding',{headers:{cookie:'kg_staff=e2e-staff-recovery'}})).status()).toBe(401);
 expect((await request.post('/api/invitation/info',{headers:{origin:base},data:{token:'e2e-old-recovery-invitation'}})).status()).toBe(410);
});
