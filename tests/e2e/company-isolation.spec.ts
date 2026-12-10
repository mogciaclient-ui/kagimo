import {test,expect} from '@playwright/test';

const headers={origin:'http://localhost:43827',cookie:'kg_session=e2e-isolation-admin'};

test('company overview returns only its audit logs, including for shared users',async({request})=>{
 const response=await request.get('/api/admin/overview',{headers});expect(response.status()).toBe(200);
 const {logs}=await response.json();
 expect(logs.filter((l:any)=>l.action==='isolation.visible')).toHaveLength(6);
 expect(logs.some((l:any)=>l.action==='isolation.hidden'||l.action==='isolation.personal')).toBe(false);
 expect(new Set(logs.map((l:any)=>l.organization_id)).size).toBe(1);
});

test('company admin cannot revoke shared, employee or outside credentials; single-company revocation still works',async({request})=>{
 const overview=await (await request.get('/api/admin/overview',{headers})).json();
 for(const name of ['shared','suspended-shared','employee']){
  const credential=overview.credentials.find((c:any)=>c.name===`isolation-${name}`);expect(credential).toBeTruthy();
  const response=await request.post('/api/admin/credential',{headers,data:{id:credential.id}});expect(response.status()).toBe(403);
  const personal=await request.get('/api/me',{headers:{cookie:`kg_session=e2e-isolation-${name}`}});expect(personal.status()).toBe(200);
  expect((await personal.json()).credentials.find((c:any)=>c.id===credential.id).revoked_at).toBeNull();
 }
 const outside=await (await request.get('/api/me',{headers:{cookie:'kg_session=e2e-isolation-outsider'}})).json();
 expect((await request.post('/api/admin/credential',{headers,data:{id:outside.credentials[0].id}})).status()).toBe(403);
 expect((await request.get('/api/me',{headers:{cookie:'kg_session=e2e-isolation-outsider'}})).status()).toBe(200);
 expect((await request.post('/api/admin/credential',{headers:{...headers,cookie:'kg_session=e2e-isolation-shared'},data:{id:overview.credentials[0].id}})).status()).toBe(403);
 const single=overview.credentials.find((c:any)=>c.name==='isolation-single');
 expect((await request.post('/api/admin/credential',{headers,data:{id:single.id}})).status()).toBe(200);
 expect((await request.get('/api/me',{headers:{cookie:'kg_session=e2e-isolation-single'}})).status()).toBe(401);
});
