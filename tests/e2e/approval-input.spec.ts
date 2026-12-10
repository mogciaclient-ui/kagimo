import {test,expect} from '@playwright/test';
import {PNG} from 'pngjs';
import jsQR from 'jsqr';
const base='http://localhost:43827';
async function requestQR(page:import('@playwright/test').Page){
 const response=await page.request.post('/api/login/create',{headers:{Origin:base},data:{}});expect(response.ok()).toBeTruthy();const request=await response.json();const png=PNG.sync.read(Buffer.from(request.qr.split(',')[1],'base64'));const url=new URL(jsQR(new Uint8ClampedArray(png.data),png.width,png.height)!.data);return {...request,url:url.href,token:url.hash.slice(1)};
}
test('approval requires a complete typed number; scan reveals no candidates and cancelling invalidates the request',async({page})=>{
 const r=await requestQR(page);await page.goto(r.url);
 const field=page.getByLabel('PCに表示されている2桁の番号を入力',{exact:true}),approve=page.getByRole('button',{name:'本人確認してログイン'});
 await expect(field).toHaveAttribute('inputmode','numeric');await expect(approve).toBeDisabled();await expect(page.getByText('メールやチャットで届いたQRは承認しないでください。',{exact:false})).toBeVisible();
 const scan=await page.request.post('/api/login/scan',{headers:{Origin:base},data:{id:r.id,token:r.token}});const data=await scan.json();expect(data).not.toHaveProperty('candidates');expect(data).not.toHaveProperty('number');
 await field.fill('1');await expect(approve).toBeDisabled();await field.fill('４２');await expect(field).toHaveValue('42');await expect(approve).toBeEnabled();
 await page.getByRole('button',{name:'心当たりがない・取り消す'}).click();await expect(page.getByRole('heading',{name:'ログインを拒否しました'})).toBeVisible();
 expect((await (await page.request.get('/api/login/status?id='+r.id)).json()).status).toBe('denied');
 const retry=await page.request.post('/api/login/options',{headers:{Origin:base},data:{id:r.id,token:r.token,number:String(r.number)}});expect(retry.status()).toBe(410);
});
test('malformed numbers cannot produce a challenge; a wrong valid number invalidates the QR',async({page})=>{
 const r=await requestQR(page);
 for(const number of ['',String(r.number).slice(0,1),[r.number],{},true]){
  const response=await page.request.post('/api/login/options',{headers:{Origin:base},data:{id:r.id,token:r.token,number}});expect(response.status()).toBe(400);
 }
 const bad=await page.request.post('/api/login/options',{headers:{Origin:base},data:{id:r.id,token:r.token,number:r.number===99?'98':'99'}});expect(bad.status()).toBe(403);expect((await bad.json()).code).toBe('LOGIN_DENIED');
 const good=await page.request.post('/api/login/options',{headers:{Origin:base},data:{id:r.id,token:r.token,number:String(r.number)}});expect(good.status()).toBe(410);
});
