import type {NextApiRequest,NextApiResponse} from 'next';
import {handleIdentity} from '../../../lib/oidc-handler';

export const config={api:{bodyParser:false,externalResolver:true}};
export default async function identity(req:NextApiRequest,res:NextApiResponse){
 const parts=req.query.identityPath;
 if(!Array.isArray(parts)||!['oidc','.well-known','interaction','authorize','token','userinfo','jwks','logout'].includes(parts[0])){res.status(404).end();return;}
 const url=new URL(req.url||'/','https://www.kagimo.app');
 url.searchParams.delete('identityPath');
 req.url=`/${parts.map(encodeURIComponent).join('/')}${url.search}`;
 try{if(!await handleIdentity(req,res))res.status(404).end();}
 catch(error){console.error('identity_request_failed',error instanceof Error?error.name:'unknown');if(!res.headersSent)res.status(500);res.end('ログインをやり直してください');}
}
