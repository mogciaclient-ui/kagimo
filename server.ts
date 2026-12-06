import {isPublicPage} from './src/lib/public-pages';
import {createServer} from 'node:http';
import next from 'next';
import {handleIdentity} from './src/lib/oidc-handler';
import {origin,secure,rpID} from './src/lib/core';
const dev=process.env.NODE_ENV!=='production';
if(!dev){for(const name of ['DATABASE_URL','RESEND_API_KEY','OIDC_JWKS','OIDC_COOKIE_KEYS','SIGNAL_REDIRECT_URI'])if(!process.env[name])throw new Error(`${name} is required in production`);}
if(!dev&&(!secure||!['https://kagimo.app','https://www.kagimo.app'].includes(origin)||rpID!=='kagimo.app'))throw new Error('Production requires a kagimo.app HTTPS origin and RP_ID=kagimo.app');
const port=Number(process.env.PORT||3000);const app=next({dev,hostname:'0.0.0.0',port});
await app.prepare();
const nextHandler=app.getRequestHandler();
createServer(async(req,res)=>{
 try{
  const url=new URL(req.url||'/',origin);
  if(req.headers.host===(process.env.ADMIN_ORIGIN?new URL(process.env.ADMIN_ORIGIN).host:'admin.kagimo.app')||!isPublicPage(url.pathname)&&!['/robots.txt','/sitemap.xml'].includes(url.pathname))res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
  if(await handleIdentity(req,res))return;
  await nextHandler(req,res);
 }catch(error){console.error('Request failed',error instanceof Error?error.name:'unknown');if(!res.headersSent)res.writeHead(500,{'Content-Type':'text/plain'});res.end('要求を処理できませんでした。ログインをやり直してください。');}
}).listen(port,'0.0.0.0',()=>console.log(`kagimo. listening on ${origin}`));
