import {test,expect} from '@playwright/test';
const base='http://localhost:43827',workspace='22222222-2222-4222-8222-222222222222';
async function setup(page:import('@playwright/test').Page,context:import('@playwright/test').BrowserContext){
 await context.addCookies([{name:'kg_staff',value:'e2e-staff-1',url:base}]);
 await page.route('**/api/staff/customers?*',route=>route.fulfill({json:{enabled:true,customers:[]}}));
}
test('owner explicitly confirms an existing workspace and can then issue customer accounts',async({page,context})=>{
 await setup(page,context);let connected=false;
 await page.route('**/api/staff/signal-workspaces**',async route=>{
  if(route.request().method()==='GET'){
   const organizationId=new URL(route.request().url()).searchParams.get('organizationId');
   await route.fulfill({json:{enabled:true,organizationId,current:connected?{id:workspace,name:'MOGCIA Signal'}:null,items:[{id:workspace,name:'MOGCIA Signal'}],nextCursor:null}});
  }else{
   const body=route.request().postDataJSON();expect(body.action).toBe('link');expect(body.workspaceId).toBe(workspace);expect(body.confirmed).toBe(true);expect(body.actor).toBeUndefined();connected=true;
   await route.fulfill({json:{organizationId:body.organizationId,operationId:'operation',workspace:{id:workspace,name:'MOGCIA Signal'}}});
  }
 });
 await page.goto('/staff');await page.getByRole('button',{name:'MOGCIA',exact:true}).click();
 const connect=page.getByRole('button',{name:'選んだ作業場所を接続'}),invite=page.getByRole('button',{name:'アカウントを発行して招待'});
 await expect(invite).toBeDisabled();await expect(connect).toBeDisabled();
 await page.getByLabel('Signal.の作業場所',{exact:true}).selectOption(workspace);await expect(connect).toBeDisabled();
 await page.getByLabel('この会社のお客さまが使う作業場所であることを確認しました').check();
 await page.screenshot({path:'test-results/workspace-confirmation.png',fullPage:true});
 await connect.click();await expect(page.getByText('接続済み：')).toBeVisible();await expect(invite).toBeEnabled();
 await expect(page.getByRole('button',{name:'選んだ作業場所を接続'})).toHaveCount(0);
});

test('create failure stays retryable and a successful create reveals the connected workspace',async({page,context})=>{
 await setup(page,context);let attempts=0;
 await page.route('**/api/staff/signal-workspaces**',async route=>{
  if(route.request().method()==='GET')return route.fulfill({json:{enabled:true,organizationId:new URL(route.request().url()).searchParams.get('organizationId'),current:null,items:[],nextCursor:null}});
  const body=route.request().postDataJSON();expect(body.action).toBe('create');expect(body.name).toBe('Customer workspace');expect(body.workspaceId).toBeUndefined();attempts++;
  if(attempts===1)return route.fulfill({status:503,json:{error:'Signalに接続できませんでした'}});
  return route.fulfill({json:{organizationId:body.organizationId,operationId:'operation',workspace:{id:workspace,name:body.name}}});
 });
 await page.goto('/staff');await page.getByRole('button',{name:'MOGCIA',exact:true}).click();
 await page.getByLabel('接続方法').selectOption('new');await page.getByLabel('新しい作業場所の名前').fill('Customer workspace');
 await page.getByLabel('この会社のお客さまが使う作業場所であることを確認しました').check();
 await page.getByRole('button',{name:'作業場所を作成して接続'}).click();await expect(page.getByRole('alert').filter({hasText:'Signalに接続できませんでした'})).toBeVisible();
 await expect(page.getByRole('button',{name:'アカウントを発行して招待'})).toBeDisabled();
 await page.getByRole('button',{name:'作業場所を作成して接続'}).click();await expect(page.getByText('接続済み：')).toContainText('Customer workspace');
});

test('workspace endpoints reject lower roles, expired authentication, and activation before Signal is ready',async({request})=>{
 const headers={origin:base,cookie:'kg_staff=e2e-staff-1'};
 const orgs=await (await request.get('/api/staff/organizations',{headers})).json(),organizationId=orgs.find((o:{name:string})=>o.name==='MOGCIA').id;
 expect((await request.get(`/api/staff/signal-workspaces?organizationId=${organizationId}`,{headers:{cookie:'kg_staff=e2e-staff-2'}})).status()).toBe(403);
 const body={action:'create',organizationId,name:'Customer workspace',reason:'Company onboarding',confirmed:true};
 expect((await request.post('/api/staff/signal-workspaces',{headers:{...headers,cookie:'kg_staff=e2e-staff-stale'},data:body})).status()).toBe(403);
 expect((await request.post('/api/staff/signal-workspaces',{headers,data:body})).status()).toBe(503);
});
