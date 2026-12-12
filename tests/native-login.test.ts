import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {beginNativeLogin,pollNativeLogin,sealNativeCookie,openNativeCookie,popupResult,nativeAction,type NativeAdapter} from '../src/lib/native-login';
const settings={issuer:'https://id.example',origin:'https://tool.example',clientId:'tool',callback:'https://tool.example/callback'};
const authorization=()=>settings.issuer+'/oidc/auth?'+new URLSearchParams({client_id:'tool',redirect_uri:settings.callback,response_type:'code',state:'state-123',nonce:'nonce',code_challenge:'challenge',code_challenge_method:'S256'});
function transport(changeCallback=false){
 let status='pending';const visited:string[]=[];
 const fetcher=(async(input,options)=>{
  const url=new URL(String(input));visited.push(url.href);assert.equal(options?.redirect,'manual');assert.equal(url.origin,settings.issuer);
  if(url.pathname==='/oidc/auth')return new Response(null,{status:303,headers:{location:'/interaction/id','Set-Cookie':'_interaction=provider; HttpOnly'}});
  if(url.pathname==='/interaction/id')return new Response(null,{status:303,headers:{location:'/login','Set-Cookie':'kg_interaction=signed-context; HttpOnly'}});
  if(url.pathname==='/api/login/create'){assert.match((options?.headers as any).Cookie,/kg_interaction=signed-context/);return Response.json({id:'request-id',number:42,qr:'data:image/png;base64,AA==',expiresAt:new Date(Date.now()+60000).toISOString()},{headers:{'Set-Cookie':'kg_browser=browser-secret; HttpOnly'}});}
  if(url.pathname==='/api/login/status')return Response.json({status});
  if(url.pathname==='/api/login/redeem'){assert.match((options?.headers as any).Cookie,/kg_browser=browser-secret/);return Response.json({redirect:'/interaction/id/finish'},{headers:{'Set-Cookie':'kg_session=session-secret; HttpOnly'}});}
  if(url.pathname==='/interaction/id/finish'){assert.match((options?.headers as any).Cookie,/kg_session=session-secret/);return new Response(null,{status:303,headers:{location:settings.callback+'?state='+(changeCallback?'wrong':'state-123')+'&code=code'}});}
  throw Error('Unexpected remote endpoint');
 }) as typeof fetch;
 return {fetcher,visited,approve:()=>{status='approved';}};
}
test('native QR keeps provider browser secrets on the server and validates callback state',async()=>{
 const t=transport(),start=await beginNativeLogin(authorization(),settings,t.fetcher);
 assert.deepEqual(Object.keys(start.public).sort(),['expiresAt','id','number','qr']);assert.equal(start.flow.cookies.kg_browser,'browser-secret');
 assert.deepEqual(await pollNativeLogin(start.flow,settings,'request-id',t.fetcher),{status:'pending'});
 await assert.rejects(()=>pollNativeLogin(start.flow,settings,'another-request',t.fetcher));
 t.approve();assert.deepEqual(await pollNativeLogin(start.flow,settings,'request-id',t.fetcher),{status:'complete',callback:settings.callback+'?state=state-123&code=code'});
 assert.ok(t.visited.every(url=>url.startsWith(settings.issuer)));
 const bad=transport(true),other=await beginNativeLogin(authorization(),settings,bad.fetcher);bad.approve();await assert.rejects(()=>pollNativeLogin(other.flow,settings,'request-id',bad.fetcher));
});
test('native transport rejects foreign redirects, oversized responses and untrusted requests',async()=>{
 await assert.rejects(()=>beginNativeLogin(authorization().replace('S256','plain'),settings));
 await assert.rejects(()=>beginNativeLogin(authorization(),settings,(async()=>new Response(null,{status:303,headers:{location:'https://attacker.example/collect'}})) as typeof fetch));
 await assert.rejects(()=>beginNativeLogin(authorization(),settings,(async(input)=>String(input).includes('/api/login/create')?new Response(' '.repeat(128001)):new Response(null,{status:303,headers:{location:'/login','Set-Cookie':'kg_interaction=fixture'}})) as typeof fetch));
 const adapter={...settings} as NativeAdapter;
 assert.equal((await nativeAction(new Request(settings.origin+'/native',{method:'POST',headers:{Origin:'https://attacker.example'},body:'{}'}),adapter)).status,403);
 const key=randomBytes(32),sealed=sealNativeCookie('server-only-state',key,settings.origin);assert.equal(openNativeCookie(sealed,key,settings.origin),'server-only-state');assert.throws(()=>openNativeCookie(sealed,key,'https://another.example'));assert.throws(()=>openNativeCookie(sealed.slice(0,-2)+'AA',key,settings.origin));
});
test('popup completion sends only state and result to the fixed tool origin with a matching nonce',async()=>{
 const response=popupResult(settings.origin,'state</script>',true,'/workspace'),html=await response.text();
 assert.ok(html.includes('https://tool.example'));assert.ok(!html.includes('state</script>'));assert.ok(!html.includes('access_token'));
 const nonce=html.match(/script nonce="([^"]+)"/)![1];assert.ok(response.headers.get('content-security-policy')!.includes(`nonce-${nonce}`));assert.throws(()=>popupResult(settings.origin,'state',true,'https://attacker.example'));
});
