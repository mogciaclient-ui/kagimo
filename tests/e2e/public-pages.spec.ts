import {test,expect} from '@playwright/test';
test('public guidance is anonymous, responsive, and contains no authentication controls',async({page})=>{
 const requests:string[]=[];page.on('request',r=>requests.push(r.url()));
 for(const width of [320,390,1440]){
  await page.setViewportSize({width,height:900});
  for(const path of ['/','/help','/security']){
   const response=await page.goto(path);expect(response?.status()).toBe(200);
   await expect(page.locator('h1')).toBeVisible();await expect(page.locator('input,form')).toHaveCount(0);
   await expect(page.getByRole('navigation',{name:'公開ページ'})).toBeVisible();
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
   await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content',/index, follow/);
   await expect(page.getByRole('link',{name:'プライバシーポリシー'})).toHaveAttribute('href','https://www.mogcia.net/privacy-policy');
  }
 }
 expect(requests.some(url=>url.includes('/api/login/'))).toBeFalsy();
 await page.goto('/');await expect(page.locator('.public-steps ol > li')).toHaveCount(3);await expect(page.locator('.public-promises ul > li')).toHaveCount(4);
 await page.getByRole('link',{name:'MOGCIAの管理画面を開く'}).click();await expect(page).toHaveURL(/\/staff\/contracts$/);
 await page.goto('/security');await expect(page.locator('.public-safety-rules > li')).toHaveCount(5);await expect(page.locator('.public-address-examples a')).toHaveCount(0);
});
test('only the three guidance pages can be indexed; authentication links to guidance',async({page,request})=>{
 const sitemap=await (await request.get('/sitemap.xml')).text();expect([...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(m=>m[1])).toEqual(['https://kagimo.app/','https://kagimo.app/help','https://kagimo.app/security']);
 for(const path of ['/login?intent=account','/approve/00000000-0000-4000-8000-000000000000','/invite','/account','/admin']){
  const response=await page.goto(path);expect(response?.headers()['x-robots-tag']).toContain('noindex');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content',/noindex/);
 }
 await page.goto('/login?intent=account');await expect(page.getByRole('button',{name:'パスキーでログイン'})).toBeVisible();await expect(page.locator('.reference-qr')).toHaveCount(0);
 await expect(page.getByRole('link',{name:'ログインできないとき',exact:true})).toBeVisible();await expect(page.getByRole('link',{name:'安全のためのお知らせ',exact:true})).toBeVisible();
});
