import {test,expect,type BrowserContext,type Page} from '@playwright/test';
import {createHash,randomBytes} from 'node:crypto';
import jsQR from 'jsqr';
import {PNG} from 'pngjs';
async function virtualKey(context:BrowserContext,page:Page){
 const cdp=await context.newCDPSession(page);await cdp.send('WebAuthn.enable');
 const {authenticatorId}=await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
 return {cdp,authenticatorId};
}
test('QR API rejects other browsers, cross-origin writes, and mismatched numbers',async({playwright})=>{
 const a=await playwright.request.newContext({baseURL:'http://localhost:43827',extraHTTPHeaders:{Origin:'http://localhost:43827'}});
 const b=await playwright.request.newContext({baseURL:'http://localhost:43827',extraHTTPHeaders:{Origin:'http://localhost:43827'}});
 const created=await a.post('/api/login/create',{data:{}});expect(created.ok()).toBeTruthy();const qr=await created.json();expect(qr.number).toBeGreaterThanOrEqual(10);expect(qr.qr).toContain('data:image/png');
 expect((await b.get(`/api/login/status?id=${qr.id}`)).status()).toBe(403);
 expect((await b.post('/api/login/redeem',{data:{id:qr.id}})).status()).toBe(403);
 expect((await a.post('/api/login/create',{data:{},headers:{Origin:'https://untrusted.example'}})).status()).toBe(403);
 expect((await a.get('/api/admin/overview')).status()).toBe(401);
 expect((await a.post('/api/login/scan',{data:{id:qr.id,token:'incorrect-secret'}})).status()).toBe(404);
 await a.dispose();await b.dispose();
});
test('missing WebAuthn API gives guidance instead of an OS-version guarantee',async({page})=>{
 await page.addInitScript(()=>{Object.defineProperty(window,'PublicKeyCredential',{value:undefined,configurable:true});});
 await page.goto('/login');await page.getByRole('button',{name:'このPCで認証する（PCのパスキー・セキュリティキー）'}).click();await page.getByRole('button',{name:'パスキーでログイン'}).click();
 await expect(page.locator('.error[role=alert]')).toContainText('このブラウザではパスキーを利用できません');
 await page.goto('/help#passkey-support');await expect(page.locator('#passkey-support')).toBeVisible();
 await expect(page.locator('#passkey-support')).toBeVisible();
});
test('real WebAuthn registration → QR approval → same-PC redemption → admin → OIDC PKCE',async({browser,page,context})=>{
 const key=await virtualKey(context,page);
 await page.goto('/invite#token=e2e-invitation-only-not-for-production');
 await expect(page.getByText('MOGCIA からの招待',{exact:true})).toBeVisible();
 await expect(page.getByRole('heading',{name:'登録用のQR'})).toBeVisible();
 await page.screenshot({path:'test-results/invitation-desktop.png',fullPage:true});
 await page.getByRole('button',{name:'スマホを使えない場合（このPCかセキュリティキーで登録）'}).click();
 await page.getByLabel('この端末の名前').fill('仕事用のMac');
 await page.getByRole('button',{name:'この端末を登録',exact:true}).click();
 await expect(page.getByRole('heading',{name:'登録できました'})).toBeVisible();
 await page.getByRole('link',{name:'マイページへ'}).click();await expect(page.getByRole('heading',{name:'マイページ.'})).toBeVisible();
 await expect(page.getByRole('heading',{name:'仕事用のMac',exact:true})).toBeVisible();
 await page.goto('/admin');await expect(page.getByText('taro@example.com')).toBeVisible();
 await page.screenshot({path:'test-results/admin-desktop.png',fullPage:true});
 await page.goto('/login');await expect(page.getByAltText('登録済みのスマホで読み取るログイン用QRコード')).toBeVisible();
 await page.screenshot({path:'test-results/login-desktop.png',fullPage:true});
 const qr=await page.getByAltText('登録済みのスマホで読み取るログイン用QRコード').getAttribute('src');expect(qr).toContain('data:image/png');
 // Decode the rendered QR rather than reading a server secret or adding a development approval route.
 const pixels=PNG.sync.read(Buffer.from(qr!.split(',')[1],'base64'));
 const qrURL=jsQR(new Uint8ClampedArray(pixels.data),pixels.width,pixels.height)?.data;
 expect(qrURL).toBeTruthy();
 const number=await page.locator('.reference-number strong').textContent();
 const phone=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'});
 const phonePage=await phone.newPage();const phoneKey=await virtualKey(phone,phonePage);
 const credentials=await key.cdp.send('WebAuthn.getCredentials',{authenticatorId:key.authenticatorId});
 for(const credential of credentials.credentials)await phoneKey.cdp.send('WebAuthn.addCredential',{authenticatorId:phoneKey.authenticatorId,credential});
 await phonePage.goto(qrURL!);await expect(phonePage.getByRole('heading',{name:'このログインはあなたですか？'})).toBeVisible();
 await phonePage.getByRole('button',{name:number!,exact:true}).click();
 await phonePage.screenshot({path:'test-results/approval-mobile.png',fullPage:true});
 await phonePage.getByRole('button',{name:'本人確認して承認する'}).click();
 await expect(phonePage.getByRole('heading',{name:'ログインを承認しました'})).toBeVisible();
 await expect(page).toHaveURL(/\/account$/);await expect(page.getByText('ログイン成功',{exact:true})).toBeVisible();
 await phonePage.goto('/help');await phonePage.goto(qrURL!);await expect(phonePage.getByRole('heading',{name:'このQRはもう使われています'})).toBeVisible();
 await phonePage.screenshot({path:'test-results/qr-used-mobile.png',fullPage:true});
 await phonePage.getByRole('button',{name:'管理者に知らせる'}).click();await expect(phonePage.getByRole('button',{name:'管理者向けの履歴に記録しました'})).toBeDisabled();
 await page.goto('/admin/history');await expect(page.getByText('使用済みQRの報告',{exact:true})).toBeVisible();
 await page.goto('/admin/settings');await page.getByText('スマホのみ',{exact:true}).click();await page.getByRole('button',{name:'変更する',exact:true}).click();await expect(page.getByRole('radio').first()).toBeChecked();
 // Public top → own account remains usable under the mobile-only policy.
 await phone.clearCookies();await phone.addCookies([{name:'kg_interaction',value:'stale-value',domain:'localhost',path:'/'}]);
 await phonePage.goto('/');await phonePage.getByRole('link',{name:'スマホでマイページを開く'}).click();
 await phonePage.getByRole('link',{name:'パスキーでログイン'}).click();await expect(phonePage).toHaveURL(/intent=account/);
 await phonePage.getByRole('button',{name:'パスキーでログイン'}).click();await expect(phonePage).toHaveURL(/\/account$/);await expect(phonePage.getByRole('heading',{name:'マイページ.'})).toBeVisible();
 await page.getByText('スマホ ＋ PC・セキュリティキー',{exact:true}).click();await page.getByRole('button',{name:'変更する',exact:true}).click();await expect(page.getByRole('radio').nth(1)).toBeChecked();
 // Pairing requires verification on both the new and existing devices.
 await page.goto('/account');await page.getByRole('button',{name:'端末を追加 ＋'}).click();
 const pairing=page.getByAltText('端末追加用のQRコード');await expect(pairing).toBeVisible();
 const pairPixels=PNG.sync.read(Buffer.from((await pairing.getAttribute('src'))!.split(',')[1],'base64'));
 const pairURL=jsQR(new Uint8ClampedArray(pairPixels.data),pairPixels.width,pairPixels.height)!.data;
 const newContext=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'});
 const newPage=await newContext.newPage();await virtualKey(newContext,newPage);await newPage.goto(pairURL);
 await newPage.getByRole('button',{name:'この端末のパスキーを作成'}).click();await expect(newPage.getByRole('heading',{name:'元の端末で、追加を許可'})).toBeVisible();
 await page.getByRole('button',{name:'本人確認して、追加を許可'}).click();await expect(page.locator('.device-card')).toHaveCount(2);await newContext.close();
 // A mismatched number invalidates the request immediately.
 await page.goto('/login');const mismatchQR=page.getByAltText('登録済みのスマホで読み取るログイン用QRコード');await expect(mismatchQR).toBeVisible();
 const mismatchPixels=PNG.sync.read(Buffer.from((await mismatchQR.getAttribute('src'))!.split(',')[1],'base64'));
 const mismatchURL=jsQR(new Uint8ClampedArray(mismatchPixels.data),mismatchPixels.width,mismatchPixels.height)!.data;
 const correct=await page.locator('.reference-number strong').textContent();await phonePage.goto(mismatchURL);
 await expect(phonePage.locator('.auth-number-choices button')).toHaveCount(3);
 const alternatives=phonePage.locator('.auth-number-choices button');for(let i=0;i<3;i++){if(await alternatives.nth(i).textContent()!==correct){await alternatives.nth(i).click();break;}}
 await phonePage.getByRole('button',{name:'本人確認して承認する'}).click();await expect(phonePage.locator('.auth-error-message [role=alert]')).toContainText('番号が一致しない');
 await expect(page.getByRole('heading',{name:'ログインできませんでした'})).toBeVisible();
 // OIDC authorization code and PKCE, capturing the registered callback request as the Signal client.
 const verifier=randomBytes(32).toString('base64url'),challenge=createHash('sha256').update(verifier).digest('base64url');
 const params=new URLSearchParams({client_id:'signal',redirect_uri:'http://localhost:4000/auth/callback',response_type:'code',scope:'openid profile email offline_access',state:'test-state',nonce:'test-nonce',code_challenge:challenge,code_challenge_method:'S256',prompt:'login consent'});
 let callback='';page.on('request',request=>{if(request.url().startsWith('http://localhost:4000/auth/callback?'))callback=request.url();});
 await page.goto(`/oidc/auth?${params}`);await page.getByRole('button',{name:'このPCで認証する（PCのパスキー・セキュリティキー）'}).click();await page.getByRole('button',{name:'パスキーでログイン'}).click();
 await expect.poll(()=>callback).toContain('code=');const callbackUrl=new URL(callback);expect(callbackUrl.searchParams.get('state')).toBe('test-state');
 const tokens=await context.request.post('/oidc/token',{form:{grant_type:'authorization_code',client_id:'signal',code:callbackUrl.searchParams.get('code')!,redirect_uri:'http://localhost:4000/auth/callback',code_verifier:verifier}});
 expect(tokens.status()).toBe(200);const payload=await tokens.json();expect(payload.id_token).toBeTruthy();expect(payload.expires_in).toBe(600);expect(payload.refresh_token).toBeTruthy();
 const refreshed=await context.request.post('/oidc/token',{form:{grant_type:'refresh_token',client_id:'signal',refresh_token:payload.refresh_token}});expect(refreshed.status()).toBe(200);const rotated=await refreshed.json();expect(rotated.access_token).toBeTruthy();expect(rotated.refresh_token).not.toBe(payload.refresh_token);
 const info=await context.request.get('/oidc/me',{headers:{Authorization:`Bearer ${payload.access_token}`}});expect(info.status()).toBe(200);expect((await info.json()).email).toBe('taro@example.com');
 await phone.close();
});
