import {PNG} from 'pngjs';
import jsQR from 'jsqr';
import {test,expect} from '@playwright/test';
const base='http://localhost:43827';

test('anonymous account entry requires staff authentication and never exposes personal data',async({page,request})=>{
 const response=await request.get('/api/staff/account');expect(response.status()).toBe(401);expect(response.headers()['cache-control']).toBe('no-store');
 await page.goto('/account');await expect(page).toHaveURL(/\/staff\/account$/);
 await expect(page.getByRole('link',{name:'パスキーで本人確認',exact:true})).toBeVisible();await expect(page.locator('.identity-card')).toHaveCount(0);
 await page.goto('/');await page.getByRole('link',{name:'MOGCIAの管理画面を開く'}).click();await expect(page).toHaveURL(/\/staff\/contracts$/);await expect(page.locator('.identity-card')).toHaveCount(0);
 await page.goBack();await expect(page.locator('.public-hero')).toBeVisible();
});

test('employee settings use the same staff session and reject stale, foreign, and cross-origin writes',async({page,context,playwright})=>{
 await context.addCookies([{name:'kg_staff',value:'e2e-personal-reader',url:base}]);
 await page.goto('/staff?section=account');await expect(page.getByRole('heading',{name:'自分の端末と履歴.'})).toBeVisible();
 const response=await page.request.get('/api/staff/account');expect(response.ok()).toBeTruthy();const me=await response.json();expect(me.name).toBe('端末表示テスト社員');expect(me.sessions.some((s:{id:string})=>s.id===me.currentSession)).toBe(true);
 expect((await page.request.post('/api/staff/account/revoke',{headers:{Origin:'https://untrusted.example'},data:{id:me.currentSession,kind:'session'}})).status()).toBe(403);
 expect((await page.request.post('/api/staff/account/revoke',{headers:{Origin:base},data:{id:'00000000-0000-4000-8000-000000000000',kind:'session'}})).status()).toBe(404);
 expect((await page.request.post('/api/staff/account/revoke',{headers:{Origin:base},data:{id:me.credentials[0].id,kind:'credential'}})).status()).toBe(400);
 const stale=await playwright.request.newContext({baseURL:base,extraHTTPHeaders:{cookie:'kg_staff=e2e-staff-stale',Origin:base}});
 try{expect((await stale.get('/api/staff/account')).status()).toBe(200);expect((await stale.post('/api/staff/account/devices/create',{data:{}})).status()).toBe(403);}finally{await stale.dispose();}
 await page.route('**/api/staff/account',route=>route.fulfill({status:401,json:{error:'セッションの有効期限が切れました'}}));
 await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
 await expect(page.locator('.identity-card')).toHaveCount(0);await expect(page.getByRole('link',{name:'パスキーでログイン',exact:true})).toBeVisible();
});

test('an employee pairs a new phone, verifies with the existing passkey, and can revoke only their own keys',async({page,context,browser})=>{
 const cdp=await context.newCDPSession(page);await cdp.send('WebAuthn.enable');await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
 await page.goto('/invite#token=e2e-settings-registration');await page.getByRole('button',{name:'スマホを使えない場合（このPCかセキュリティキーで登録）'}).click();await page.getByLabel('この端末の名前').fill('元の端末');await page.getByRole('button',{name:'この端末を登録',exact:true}).click();await expect(page.getByRole('heading',{name:'登録できました'})).toBeVisible();
 await page.goto('/login?intent=staff');await expect(page).toHaveURL(/\/staff\/contracts$/);await page.getByRole('button',{name:'自分の端末と履歴',exact:true}).click();
 await expect(page.getByRole('heading',{name:'元の端末',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'端末を追加 ＋'}).click();const image=page.getByAltText('端末追加用のQRコード');await expect(image).toBeVisible();const png=PNG.sync.read(Buffer.from((await image.getAttribute('src'))!.split(',')[1],'base64'));const url=jsQR(new Uint8ClampedArray(png.data),png.width,png.height)!.data;
 const phone=await browser.newContext({userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'});
 try{
  const mobile=await phone.newPage(),phoneKey=await phone.newCDPSession(mobile);await phoneKey.send('WebAuthn.enable');await phoneKey.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
  await mobile.goto(url);await mobile.getByLabel('この端末の名前').fill('新しいスマホ');await mobile.getByRole('button',{name:'この端末のパスキーを作成'}).click();await expect(mobile.getByRole('heading',{name:'元の端末で、追加を許可'})).toBeVisible();
  await expect(page.getByRole('button',{name:'本人確認して、追加を許可'})).toBeVisible();
  const before=await (await page.request.get('/api/staff/account')).json();expect(before.credentials.filter((c:{revoked_at:string|null})=>!c.revoked_at)).toHaveLength(1);
  await page.getByRole('button',{name:'本人確認して、追加を許可'}).click();await expect(page.getByRole('heading',{name:'新しいスマホ',exact:true})).toBeVisible();
  const after=await (await page.request.get('/api/staff/account')).json();const phoneCredential=after.credentials.find((c:{device_name:string})=>c.device_name==='新しいスマホ');expect(phoneCredential).toBeTruthy();
  await page.locator('.device-card').filter({has:page.getByRole('heading',{name:'新しいスマホ',exact:true})}).getByRole('button',{name:'この鍵を削除'}).click();await page.getByRole('button',{name:'実行する',exact:true}).click();
  await expect(page.locator('.device-card.revoked')).toContainText('新しいスマホ');
  expect((await page.request.get('/api/staff/organizations')).status()).toBe(200);expect((await page.request.get('/api/staff/onboarding')).status()).toBe(403);
 }finally{await phone.close();}
});
