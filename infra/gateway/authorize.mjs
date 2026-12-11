import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
// Nginx and oauth2-proxy run on the same fixed-IP VM, on loopback only.
/** @param {{issuer:string, organizationId:string, originHealthURL?:string|null, fetcher?:typeof fetch}} options */
export function createGatewayAuthorizer({issuer,organizationId,originHealthURL=null,fetcher=fetch}){
 const url=new URL(issuer);if(url.protocol!=='https:')throw Error('HTTPS issuer required');
 return async(req,res)=>{
  try{
   if(req.url==='/health'){
    if(!originHealthURL){res.writeHead(503).end('origin_health_not_configured');return;}
    const target=new URL(originHealthURL);if(target.protocol!=='https:'){res.writeHead(503).end();return;}
    const responses=await Promise.all(['http://127.0.0.1:4180/ping',new URL('/.well-known/openid-configuration',url),target].map(endpoint=>fetcher(endpoint,{method:'HEAD',redirect:'error',signal:AbortSignal.timeout(5000)})));
    res.writeHead(responses.every(response=>response.ok)?200:503,{'Content-Type':'text/plain'}).end(responses.every(response=>response.ok)?'gateway_ready':'gateway_unhealthy');return;
   }
   if(req.url!=='/authorize'){res.writeHead(404).end();return;}
   const auth=await fetcher('http://127.0.0.1:4180/oauth2/auth',{headers:{cookie:req.headers.cookie||'','X-Original-URL':req.headers['x-original-url']||''},redirect:'error',signal:AbortSignal.timeout(3000)});
   if(auth.status!==202){res.writeHead(auth.status===401?401:503).end();return;}
   const token=auth.headers.get('x-auth-request-access-token');if(!token){res.writeHead(401).end();return;}
   // Recheck live contract/member/session on EVERY request, even if the proxy cookie is valid.
   const info=await fetcher(new URL('/userinfo',url),{headers:{Authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(5000)});
   if(!info.ok){res.writeHead(info.status===401||info.status===403?401:503).end();return;}
   const person=await info.json();if(person.org_id!==organizationId||typeof person.sub!=='string'||typeof person.email!=='string'||/[\r\n]/.test(person.sub+person.email)){res.writeHead(403).end();return;}
   const headers={'X-Kagimo-User':person.sub,'X-Kagimo-Email':person.email,'X-Kagimo-Organization':person.org_id};
   const cookie=auth.headers.get('set-cookie');if(cookie)headers['Set-Cookie']=cookie;
   res.writeHead(204,headers).end();
  }catch{res.writeHead(503).end('本人確認サービスに接続できません');}
 };
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const handler=createGatewayAuthorizer({issuer:process.env.KAGIMO_ISSUER,organizationId:process.env.KAGIMO_ORGANIZATION_ID,originHealthURL:process.env.KAGIMO_ORIGIN_HEALTH_URL||null});
 createServer(handler).listen(4181,'127.0.0.1');
}
