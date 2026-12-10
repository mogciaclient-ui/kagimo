import {test,expect} from '@playwright/test';
import {PNG} from 'pngjs';
import jsQR from 'jsqr';
const base='http://localhost:43827';

for(const width of [320,390,768,1440]){
 test(`all page layouts fit at ${width}px`,async({page,context},testInfo)=>{
  test.setTimeout(120_000);
  await page.setViewportSize({width,height:900});
  await context.addCookies([{name:'kg_staff',value:'e2e-staff-1',url:base},{name:'kg_session',value:'e2e-main-fresh',url:base}]);
  const capture=async(label:string)=>{
   await expect(page.locator('h1').first()).toBeVisible();
   await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),{message:`${label} must not overflow the viewport`}).toBe(true);
   await page.screenshot({path:testInfo.outputPath(`${label}-${width}.png`),fullPage:true});
  };
  for(const [label,path] of [
   ['home','/'],['help','/help'],['security','/security'],['login','/login'],
   ['account-login','/login?intent=account'],['reauth','/login?intent=staff&reauth=1'],
   ['invitation','/invite#token=e2e-mobile-invitation-only'],['invitation-error','/invite#token=invalid'],
   ['approval-error','/approve/00000000-0000-4000-8000-000000000000'],['add-device','/devices/add'],
   ['members','/admin'],['devices','/admin/devices'],['history','/admin/history'],['settings','/admin/settings'],
  ]){await page.goto(path);await capture(label);}
  const created=await page.request.post('/api/login/create',{headers:{Origin:base},data:{}});expect(created.ok()).toBeTruthy();const r=await created.json();
  const png=PNG.sync.read(Buffer.from(r.qr.split(',')[1],'base64'));const qr=jsQR(new Uint8ClampedArray(png.data),png.width,png.height);expect(qr).toBeTruthy();
  await page.goto(qr!.data);await expect(page.getByLabel('PCに表示されている2桁の番号を入力',{exact:true})).toBeVisible();await capture('approval');
  await page.goto('/staff');await expect(page.getByRole('button',{name:'会社を追加 ＋'})).toBeVisible();await capture('staff-companies');
  await page.getByRole('button',{name:'会社を追加 ＋'}).click();await expect(page.getByRole('dialog')).toBeVisible();await page.screenshot({path:testInfo.outputPath(`staff-modal-${width}.png`),fullPage:true});await page.getByRole('button',{name:'キャンセル',exact:true}).click();
  for(const label of ['操作の記録','プランの設定','MOGCIAの社員','自分の端末と履歴']){
   await page.getByRole('navigation',{name:'MOGCIA管理メニュー'}).getByRole('button',{name:label,exact:true}).click();
   if(label==='自分の端末と履歴')await expect(page.getByRole('heading',{name:'登録済みの鍵'})).toBeVisible();
   await capture(`staff-${label}`);
  }
  await page.getByRole('button',{name:'端末を追加 ＋'}).click();await expect(page.getByRole('dialog')).toBeVisible();await page.screenshot({path:testInfo.outputPath(`pair-modal-${width}.png`),fullPage:true});
 });
}
