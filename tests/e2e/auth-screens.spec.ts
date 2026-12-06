import {test,expect} from '@playwright/test';

const mobileUA='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';

test.describe('PDF mobile screen layouts and actual failure states',()=>{
 test.use({viewport:{width:390,height:844},userAgent:mobileUA});

 test('mobile invitation shows actual company, products and editable device name',async({page})=>{
  await page.goto('/invite#token=e2e-mobile-invitation-only');
  await expect(page.getByRole('heading',{name:'このスマホを鍵として登録します'})).toBeVisible();
  await expect(page.getByText('佐藤 花子',{exact:true})).toBeVisible();
  await expect(page.getByText('hanako@example.com',{exact:true})).toBeVisible();
  await expect(page.getByLabel('この端末の名前')).toHaveValue('iPhone・Safari');
  await expect(page.getByRole('button',{name:'この端末を登録',exact:true})).toBeEnabled();
  await page.screenshot({path:'test-results/invitation-mobile.png',fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
 });

 test('an expired login QR has its own screen and no approval controls',async({page})=>{
  const response=page.waitForResponse(r=>r.url().endsWith('/api/login/scan'));
  await page.goto('/approve/11111111-2222-4333-8444-555555555555#e2e-expired-qr');
  const result=await response;expect(result.status()).toBe(410);expect((await result.json()).code).toBe('QR_EXPIRED');
  await expect(page.getByRole('heading',{name:'QRの有効期限が切れました'})).toBeVisible();
  await expect(page.getByText('QRは60秒で切れます',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'本人確認して承認する'})).toHaveCount(0);
  await page.screenshot({path:'test-results/qr-expired-mobile.png',fullPage:true});
 });

 test('expired invitation differs from the five-minute enrollment QR',async({page})=>{
  await page.goto('/invite#token=e2e-expired-invitation');
  await expect(page.getByRole('heading',{name:'招待の有効期限が切れました'})).toBeVisible();
  await expect(page.getByText('招待した会社：MOGCIA',{exact:true})).toBeVisible();
  await page.screenshot({path:'test-results/invitation-expired-mobile.png',fullPage:true});
  await page.goto('/invite#transfer=e2e-expired-transfer');
  await expect(page.getByRole('heading',{name:'登録用QRの有効期限が切れました'})).toBeVisible();
  await expect(page.getByText('登録用QRは5分で切れます',{exact:true})).toBeVisible();
 });

 test('passkey failure offers a retry and truthful desktop-registration guidance',async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(window,'PublicKeyCredential',{value:undefined,configurable:true}));
  await page.goto('/invite#token=e2e-mobile-invitation-only');
  await page.getByRole('button',{name:'この端末を登録',exact:true}).click();
  await expect(page.getByRole('heading',{name:'登録できませんでした'})).toBeVisible();
  await expect(page.getByRole('button',{name:'もう一度試す'})).toBeVisible();
  await expect(page.getByText(/iOS／iPadOS 16.4以降のSafari/)).toBeVisible();
  await expect(page.getByText('iOS 16・Android 9 以降が目安です')).toHaveCount(0);
  await page.screenshot({path:'test-results/passkey-error-mobile.png',fullPage:true});
  await page.getByRole('button',{name:'スマホを使わずに登録する'}).click();
  await expect(page.getByRole('status')).toContainText('招待メールをPCで開き');
  await page.getByRole('button',{name:'もう一度試す'}).click();
  await expect(page.getByRole('heading',{name:'登録できませんでした'})).toBeVisible();
 });
});
