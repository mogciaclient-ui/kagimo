import {test,expect} from '@playwright/test';
import jsQR from 'jsqr';
import {PNG} from 'pngjs';
import {createHash,randomBytes} from 'node:crypto';
const callback='http://localhost:4001/api/auth/callback';
test('upmo QR names the dedicated service and direct passkey reaches its exact callback',async({page,context,request,browser})=>{
 const cdp=await context.newCDPSession(page);await cdp.send('WebAuthn.enable');
 const {authenticatorId}=await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
 await page.goto('/invite#token=upmo-e2e-invitation');
 await page.getByRole('button',{name:'スマホを使えない場合（このPCかセキュリティキーで登録）'}).click();
 await page.getByRole('button',{name:'この端末を登録',exact:true}).click();
 await expect(page.getByRole('heading',{name:'登録できました'})).toBeVisible();
 const verifier=randomBytes(32).toString('base64url'),nonce=randomBytes(32).toString('hex'),state=randomBytes(32).toString('hex');
 let returned='';await page.route(callback+'**',async route=>{returned=route.request().url();await route.fulfill({body:'upmo callback test'});});
 const params=new URLSearchParams({client_id:'upmo',redirect_uri:callback,response_type:'code',scope:'openid profile email',state,nonce,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',prompt:'login',max_age:'600'});
 await page.goto('/oidc/auth?'+params);
 await expect(page.getByText('upmo.',{exact:true})).toBeVisible();
 await expect(page.getByText('localhost:4001 に戻ります')).toBeVisible();
 await page.getByRole('button',{name:'このPCで認証する（PCのパスキー・セキュリティキー）'}).click();
 await page.getByRole('button',{name:'パスキーでログイン'}).click();
 await expect.poll(()=>returned).toContain('code=');
 const result=new URL(returned);expect(result.searchParams.get('state')).toBe(state);
 const body={grant_type:'authorization_code',client_id:'upmo',code:result.searchParams.get('code')!,redirect_uri:callback,code_verifier:verifier};
 const tokenResponse=await request.post('/oidc/token',{form:body});expect(tokenResponse.status()).toBe(200);
 const tokens=await tokenResponse.json();expect(tokens.refresh_token).toBeUndefined();expect(tokens.expires_in).toBe(600);
 const info=await request.get('/oidc/me',{headers:{Authorization:`Bearer ${tokens.access_token}`}});expect(info.status()).toBe(200);
 expect(await info.json()).toMatchObject({email:'upmo@example.invalid',email_verified:true});
 expect((await info.json()).platform_role).toBeUndefined();expect((await info.json()).organizations).toBeUndefined();
 expect((await request.post('/oidc/token',{form:body})).status()).toBe(400);
 // A second authorization uses the actual rendered QR and a separate browser's verified passkey.
 returned='';await page.goto('/oidc/auth?'+params);
 const qr=page.getByAltText('登録済みのスマホで読み取るログイン用QRコード');await expect(qr).toBeVisible();
 const image=PNG.sync.read(Buffer.from((await qr.getAttribute('src'))!.split(',')[1],'base64'));
 const qrURL=jsQR(new Uint8ClampedArray(image.data),image.width,image.height)!.data;
 const number=await page.locator('.reference-number strong').textContent();
 const phone=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'});
 try {
  const phonePage=await phone.newPage(),phoneCDP=await phone.newCDPSession(phonePage);await phoneCDP.send('WebAuthn.enable');
  const phoneKey=await phoneCDP.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
  for(const credential of (await cdp.send('WebAuthn.getCredentials',{authenticatorId})).credentials)await phoneCDP.send('WebAuthn.addCredential',{authenticatorId:phoneKey.authenticatorId,credential});
  await phonePage.goto(qrURL);await expect(phonePage.getByRole('heading',{name:'目の前のPCを確認してください'})).toBeVisible();
  await expect(phonePage.getByText('upmo.',{exact:true})).toBeVisible();
  await phonePage.getByLabel('PCに表示されている2桁の番号を入力',{exact:true}).fill(number!);
  await phonePage.getByRole('button',{name:'本人確認してログイン'}).click();
  await expect(phonePage.getByRole('heading',{name:'ログインを承認しました'})).toBeVisible();
  await expect.poll(()=>returned).toContain('code=');
  const qrToken=await request.post('/oidc/token',{form:{...body,code:new URL(returned).searchParams.get('code')!}});expect(qrToken.status()).toBe(200);
  const qrInfo=await request.get('/oidc/me',{headers:{Authorization:`Bearer ${(await qrToken.json()).access_token}`}});expect(qrInfo.status()).toBe(200);
  expect((await qrInfo.json()).email).toBe('upmo@example.invalid');
 }finally{await phone.close();}

});
test('browser-supplied upmo product without provider interaction is refused',async({request})=>{
 const response=await request.post('/api/login/create',{headers:{Origin:'http://localhost:43827'},data:{product:'upmo'}});expect(response.status()).toBe(403);
});
