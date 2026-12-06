import {test,expect} from '@playwright/test';
const base='http://localhost:43827';
const headers={origin:base,cookie:'kg_staff=e2e-staff-1'};
test('owner manages staff invitation and Signal identity from the roster; lower roles and stale sessions cannot',async({page,context,request})=>{
 await context.addCookies([{name:'kg_staff',value:'e2e-staff-1',url:base}]);
 await page.goto('/staff');await page.getByRole('button',{name:'MOGCIAの社員',exact:true}).click();
 await expect(page.getByRole('heading',{name:'新しい社員を招待'})).toBeVisible();
 await expect(page.getByRole('button',{name:'設定して招待メールを送信'})).toBeVisible();
 await expect(page.getByRole('heading',{name:'社員2の登録とSignal'})).toBeVisible();
 expect((await request.get('/api/staff/onboarding',{headers:{cookie:'kg_staff=e2e-staff-2'}})).status()).toBe(403);
 const data=await (await request.get('/api/staff/onboarding',{headers})).json(),employee=data.employees.find((p:any)=>p.email==='staff2@example.com');
 const body={userId:employee.user_id,organizationId:employee.organizations[0].id,enabled:true,revision:0,reason:'Local failure and authorization check'};
 expect((await request.post('/api/staff/onboarding/signal',{headers:{...headers,cookie:'kg_staff=e2e-staff-stale'},data:body})).status()).toBe(403);
 expect((await request.post('/api/staff/onboarding/signal',{headers:{...headers,cookie:'kg_staff=e2e-staff-2'},data:body})).status()).toBe(403);
 expect((await request.post('/api/staff/onboarding/signal',{headers,data:body})).status()).toBe(503);
 const after=await (await request.get('/api/staff/onboarding',{headers})).json();
 expect(after.employees.find((p:any)=>p.user_id===employee.user_id).signal.sync_status).toBe('failed');
 expect((await request.post('/api/staff/onboarding/signal',{headers,data:body})).status()).toBe(409);
 const owner=data.employees.find((p:any)=>p.email==='staff1@example.com');
 const invite=await request.post('/api/staff/onboarding/invite',{headers,data:{name:'Pending owner',email:'pending-owner@example.invalid',organizationId:employee.organizations[0].id,role:'owner',products:[],signalAdmin:false}});
 expect(invite.status()).toBe(502); // Test mail is disabled; the pending employee has no passkey
 expect((await request.post('/api/staff/staff',{headers,data:{userId:owner.user_id,role:'viewer',status:'active',products:[]}})).status()).toBe(409);

});
