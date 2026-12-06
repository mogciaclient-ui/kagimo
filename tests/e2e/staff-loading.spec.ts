import {test,expect} from '@playwright/test';
const base='http://localhost:43827';

test('slow staff exchange and catalog never display another login button or repeat the exchange',async({page,context})=>{
 await context.addCookies([{name:'kg_session',value:'e2e-main-fresh',url:base}]);
 const issued=await page.request.post('/api/login/staff',{headers:{Origin:base},data:{}});expect(issued.status()).toBe(200);const redirect=(await issued.json()).redirect;
 let releaseExchange!:()=>void,releaseCatalog!:()=>void;
 const exchangeGate=new Promise<void>(resolve=>{releaseExchange=resolve;}),catalogGate=new Promise<void>(resolve=>{releaseCatalog=resolve;});
 let exchanges=0,catalogs=0;
 await page.route('**/api/staff/exchange',async route=>{exchanges++;await exchangeGate;await route.continue();});
 await page.route('**/api/staff/catalog',async route=>{catalogs++;await catalogGate;await route.continue();});
 try{
  await page.goto(redirect);await expect.poll(()=>exchanges).toBe(1);
  await expect(page.getByRole('status')).toContainText('管理画面');
  await expect(page.getByRole('link',{name:'パスキーで本人確認',exact:true})).toHaveCount(0);
  releaseExchange();await expect.poll(()=>catalogs).toBeGreaterThan(0);
  await expect(page.getByRole('link',{name:'パスキーで本人確認',exact:true})).toHaveCount(0);
  releaseCatalog();await expect(page.getByRole('button',{name:'会社を追加 ＋'})).toBeVisible();expect(exchanges).toBe(1);
 }finally{releaseExchange();releaseCatalog();}
});

test('temporary catalog failures retry in place without asking for another passkey',async({page,context})=>{
 await context.addCookies([{name:'kg_staff',value:'e2e-staff-1',url:base}]);let fail=true;
 await page.route('**/api/staff/catalog',async route=>{if(fail)await route.fulfill({status:503,json:{error:'一時的に読み込めません'}});else await route.continue();});
 await page.goto('/staff');await expect(page.getByRole('button',{name:'もう一度読み込む'})).toBeVisible();
 await expect(page.getByRole('link',{name:'パスキーで本人確認',exact:true})).toHaveCount(0);
 fail=false;await page.getByRole('button',{name:'もう一度読み込む'}).click();await expect(page.getByRole('button',{name:'会社を追加 ＋'})).toBeVisible();
});

test('an invalid exchange explicitly requests fresh authentication instead of bouncing through silent login',async({page,context})=>{
 await context.addCookies([{name:'kg_session',value:'e2e-main-fresh',url:base}]);let continuations=0;
 page.on('request',r=>{if(r.url().endsWith('/api/login/staff'))continuations++;});
 await page.goto('/staff#token=invalid-ticket');
 const login=page.getByRole('link',{name:'パスキーで本人確認',exact:true});await expect(login).toHaveAttribute('href',`${base}/login?intent=staff&reauth=1`);
 await login.click();await expect(page.getByRole('button',{name:'パスキーでログイン'})).toBeVisible();expect(continuations).toBe(0);
});

test('temporary session-check failures keep the console open; actual authentication failures require login',async({page,context})=>{
 await context.addCookies([{name:'kg_staff',value:'e2e-staff-1',url:base}]);await page.clock.install();let mode='normal';
 await page.route('**/api/staff/me',async route=>{if(mode==='normal')await route.continue();else await route.fulfill({status:mode==='unavailable'?503:401,json:{error:'check failed'}});});
 await page.goto('/staff');await expect(page.getByRole('button',{name:'会社を追加 ＋'})).toBeVisible();
 mode='unavailable';await page.clock.fastForward(30001);await expect(page.getByText('通信を確認できませんでした 時間をおいて再度お試しください')).toBeVisible();
 await expect(page.getByRole('button',{name:'会社を追加 ＋'})).toBeVisible();await expect(page.getByRole('link',{name:'パスキーで本人確認',exact:true})).toHaveCount(0);
 mode='expired';await page.clock.fastForward(30001);await expect(page.getByRole('link',{name:'パスキーで本人確認',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'会社を追加 ＋'})).toHaveCount(0);
});
