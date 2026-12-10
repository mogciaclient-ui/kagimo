import {test,expect} from '@playwright/test';
import {createRequire} from 'node:module';
import path from 'node:path';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import jsQR from 'jsqr';
import {PNG} from 'pngjs';
test('platform owner QR login carries both client companies before any client is invited, and role revocation removes access',async({browser,page,context,request})=>{
 const cdp=await context.newCDPSession(page);await cdp.send('WebAuthn.enable');
 const {authenticatorId}=await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
 await page.goto('/invite#token=e2e-operator-owner');await page.getByRole('button',{name:'スマホを使えない場合（このPCかセキュリティキーで登録）'}).click();await page.getByRole('button',{name:'この端末を登録',exact:true}).click();await expect(page.getByRole('heading',{name:'登録できました'})).toBeVisible();
 const headers={origin:'http://localhost:43827',cookie:'kg_staff=e2e-staff-1'};
 const companies=await (await request.get('/api/staff/organizations',{headers})).json();
 for(const name of ['ZZ Operator client A','ZZ Operator client B']){
  const org=companies.find((o:{name:string})=>o.name===name);const detail=await (await request.get(`/api/staff/organizations/${org.id}`,{headers})).json();expect(detail.members).toHaveLength(0);expect(detail.invitations).toHaveLength(0);
 }
 const callback='http://localhost:4000/auth/callback';let returned='';await page.route(`${callback}?**`,route=>{returned=route.request().url();return route.fulfill({body:'Signal callback received'});});
 const verifier=randomBytes(32).toString('base64url');
 const params=new URLSearchParams({client_id:'signal',redirect_uri:callback,response_type:'code',scope:'openid profile email offline_access',state:'operator-state',nonce:'operator-nonce',code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',prompt:'login consent'});
 await page.goto(`/oidc/auth?${params}`);
 const qr=page.getByAltText('登録済みのスマホで読み取るログイン用QRコード');await expect(qr).toBeVisible();
 const pixels=PNG.sync.read(Buffer.from((await qr.getAttribute('src'))!.split(',')[1],'base64')),url=jsQR(new Uint8ClampedArray(pixels.data),pixels.width,pixels.height)!.data;
 const number=await page.locator('.reference-number strong').textContent();
 const phone=await browser.newContext({userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'});
 try{
  const phonePage=await phone.newPage(),phoneCdp=await phone.newCDPSession(phonePage);await phoneCdp.send('WebAuthn.enable');const phoneKey=await phoneCdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
  for(const credential of (await cdp.send('WebAuthn.getCredentials',{authenticatorId})).credentials)await phoneCdp.send('WebAuthn.addCredential',{authenticatorId:phoneKey.authenticatorId,credential});
  await phonePage.goto(url);await phonePage.getByLabel('PCに表示されている2桁の番号を入力',{exact:true}).fill(number!);await phonePage.getByRole('button',{name:'本人確認してログイン'}).click();await expect(phonePage.getByRole('heading',{name:'ログインを承認しました'})).toBeVisible();await expect.poll(()=>returned).toContain('code=');
  let tokens:{access_token:string};
  if(process.env.SIGNAL_CHECKOUT_PATH){
   const fromSignal=createRequire(path.join(path.resolve(process.env.SIGNAL_CHECKOUT_PATH),'package.json')),oidc=fromSignal('openid-client'),{exchangeKagimo}=fromSignal('./lib/kagimo-oidc.ts'),{currentGrants}=fromSignal('./lib/kagimo-identity.ts');
   const config=await oidc.discovery(new URL('http://localhost:43827'),'signal',{token_endpoint_auth_method:'none'},oidc.None(),{execute:[oidc.allowInsecureRequests,oidc.enableNonRepudiationChecks]});
   const result=await exchangeKagimo(config,new URL(returned),{state:'operator-state',nonce:'operator-nonce',verifier});tokens={access_token:result.accessToken};
   const db=new PGlite();try{
    await db.exec('CREATE SCHEMA signal_identity; CREATE SCHEMA signal_operator; CREATE TABLE signal_identity.workspace_bindings(issuer text,organization_id text,workspace_id uuid,active boolean); CREATE TABLE signal_operator.operators(auth_subject text,active boolean,is_admin boolean); CREATE TABLE public.memberships(workspace_id uuid,auth_subject text); CREATE TABLE signal_operator.operator_assignments(workspace_id uuid,auth_subject text,active boolean);');
    await db.query("INSERT INTO signal_operator.operators VALUES('operational-signal',true,true)");
    for(const name of ['ZZ Operator client A','ZZ Operator client B']){const org=result.user.organizations.find((o:{name:string})=>o.name===name);expect(org).toBeTruthy();await db.query('INSERT INTO signal_identity.workspace_bindings VALUES($1,$2,$3,true)',['http://localhost:43827',org.id,randomUUID()]);}
    const grants=await currentGrants({query:(sql:string,values:unknown[])=>db.query(sql,values)},'http://localhost:43827','operational-signal',result.user.organizations);expect(grants).toHaveLength(2);expect(grants.every((g:{role:string})=>g.role==='owner')).toBe(true);
    await db.query("UPDATE signal_operator.operators SET active=false");await expect(currentGrants({query:(sql:string,values:unknown[])=>db.query(sql,values)},'http://localhost:43827','operational-signal',result.user.organizations)).rejects.toThrow();
   }finally{await db.close();}
  }else{
   const tokenResponse=await context.request.post('/oidc/token',{form:{grant_type:'authorization_code',client_id:'signal',code:new URL(returned).searchParams.get('code')!,redirect_uri:callback,code_verifier:verifier}});expect(tokenResponse.status()).toBe(200);tokens=await tokenResponse.json();
  }
  const info=await context.request.get('/oidc/me',{headers:{Authorization:`Bearer ${tokens.access_token}`}});expect(info.status()).toBe(200);const claims=await info.json();expect(claims.platform_role).toBe('owner');
  for(const name of ['ZZ Operator client A','ZZ Operator client B'])expect(claims.organizations).toContainEqual(expect.objectContaining({name,role:'owner',access:'operator'}));
  expect((await request.post('/api/staff/staff',{headers,data:{userId:claims.sub,role:'manager',status:'active',products:[]}})).status()).toBe(200);
  expect((await context.request.get('/oidc/me',{headers:{Authorization:`Bearer ${tokens.access_token}`}})).status()).not.toBe(200);
 }finally{await phone.close();}
});
