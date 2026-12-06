import {test,expect} from '@playwright/test';

test('registration on a phone does not imply a logged-in session on the invitation PC',async({page,browser})=>{
 await page.goto('/invite#token=e2e-enrollment-session');
 await expect(page.getByRole('heading',{name:'登録用のQR'})).toBeVisible();
 const phone=await browser.newContext({userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'});
 try {
  const mobile=await phone.newPage();const cdp=await phone.newCDPSession(mobile);
  await cdp.send('WebAuthn.enable');await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
  await mobile.goto('/invite#token=e2e-enrollment-session');
  await mobile.getByRole('button',{name:'この端末を登録',exact:true}).click();
  await expect(mobile.getByRole('heading',{name:'登録できました'})).toBeVisible();
  await mobile.getByRole('link',{name:'マイページへ'}).click();
  await expect(mobile.getByRole('heading',{name:'登録確認',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'スマホの登録が完了しました'})).toBeVisible();
  await expect(page.getByRole('link',{name:'このPCでログインする'})).toHaveAttribute('href','/login?intent=account');
  await expect(page.getByRole('link',{name:'マイページへ'})).toHaveCount(0);
  await page.goto('/account');
  await expect(page.getByRole('heading',{name:'この端末でログインしてください'})).toBeVisible();
  await expect(page.getByRole('link',{name:'パスキーでログイン'})).toBeVisible();
  await expect(page.getByRole('link',{name:'管理画面へ ↗'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'ログアウト ↗'})).toHaveCount(0);
 }finally{await phone.close();}
});
