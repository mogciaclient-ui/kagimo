import Provider from 'oidc-provider';
import type { AdapterPayload, Configuration } from 'oidc-provider';
import {query} from './db';
import {contractAllowed} from './contracts';
import {signalLoginAuthorized} from './signal-login-policy';
export class PostgresAdapter {
 constructor(private model:string){}
 async upsert(id:string,payload:AdapterPayload,expiresIn:number){await query(`INSERT INTO oidc_store(model,id,payload,expires_at) VALUES($1,$2,$3,now()+make_interval(secs=>$4))
 ON CONFLICT(model,id) DO UPDATE SET payload=EXCLUDED.payload,expires_at=EXCLUDED.expires_at`,[this.model,id,JSON.stringify(payload),expiresIn||86400]);}
 async find(id:string){return (await query(`SELECT payload FROM oidc_store WHERE model=$1 AND id=$2 AND expires_at>now()`,[this.model,id])).rows[0]?.payload;}
 async findByUserCode(code:string){return (await query(`SELECT payload FROM oidc_store WHERE model=$1 AND payload->>'userCode'=$2 AND expires_at>now()`,[this.model,code])).rows[0]?.payload;}
 async findByUid(uid:string){return (await query(`SELECT payload FROM oidc_store WHERE model=$1 AND payload->>'uid'=$2 AND expires_at>now()`,[this.model,uid])).rows[0]?.payload;}
 async destroy(id:string){await query('DELETE FROM oidc_store WHERE model=$1 AND id=$2',[this.model,id]);}
 async consume(id:string){await query(`UPDATE oidc_store SET payload=jsonb_set(payload,'{consumed}',to_jsonb(floor(extract(epoch FROM now()))::integer)) WHERE model=$1 AND id=$2`,[this.model,id]);}
 async revokeByGrantId(grantId:string){await query(`DELETE FROM oidc_store WHERE payload->>'grantId'=$1`,[grantId]);}
}
export function createProvider(issuer:string) {
 if(!process.env.OIDC_JWKS || !process.env.OIDC_COOKIE_KEYS) return null;
 const clientId=process.env.SIGNAL_CLIENT_ID||'signal';
 const redirect=process.env.SIGNAL_REDIRECT_URI;
 if(!redirect)throw new Error('SIGNAL_REDIRECT_URI is required');
 if(process.env.NODE_ENV==='production' && !redirect.startsWith('https://'))throw new Error('Signal callback must use HTTPS');
 const config:Configuration={
  adapter:PostgresAdapter,
  clients:[{client_id:clientId,redirect_uris:[redirect],response_types:['code'],grant_types:['authorization_code','refresh_token'],token_endpoint_auth_method:'none',application_type:'web'}],
  cookies:{keys:process.env.OIDC_COOKIE_KEYS.split(','),long:{secure:issuer.startsWith('https:'),httpOnly:true,sameSite:'lax'},short:{secure:issuer.startsWith('https:'),httpOnly:true,sameSite:'lax'}},
  jwks:JSON.parse(process.env.OIDC_JWKS),
  features:{devInteractions:{enabled:false},revocation:{enabled:true}},
  pkce:{required:()=>true},
  scopes:['openid','profile','email','offline_access'],
  issueRefreshToken:(_ctx,_client,code)=>code.scope?.split(' ').includes('offline_access')===true,
  rotateRefreshToken:true,
  claims:{openid:['sub','auth_time'],profile:['name','organizations'],email:['email','email_verified']},
  ttl:{AccessToken:600,IdToken:600,RefreshToken:43200,AuthorizationCode:60,Interaction:600,Session:43200,Grant:43200},
  routes:{authorization:'/oidc/auth',token:'/oidc/token',userinfo:'/oidc/me',jwks:'/oidc/jwks',end_session:'/oidc/session/end',revocation:'/oidc/token/revocation'},
  interactions:{url:(_ctx,interaction)=>`/interaction/${interaction.uid}`},
  async findAccount(_ctx,sub) {
   if(!await signalLoginAuthorized(sub))return undefined;
   const user=(await query(`SELECT u.* FROM users u WHERE u.id=$1 AND u.status='active' AND EXISTS
   (SELECT 1 FROM memberships m JOIN organizations o ON o.id=m.organization_id JOIN product_roles p ON p.membership_id=m.id WHERE m.user_id=u.id AND m.status='active' AND o.status='active' AND p.product='signal')`,[sub])).rows[0];
   if(!user||!await contractAllowed(sub,'signal'))return undefined;
   return {accountId:user.id,async claims(){
    const {rows}=await query(`SELECT o.id,o.name,p.role FROM memberships m JOIN organizations o ON o.id=m.organization_id
    JOIN product_roles p ON p.membership_id=m.id WHERE m.user_id=$1 AND m.status='active' AND o.status='active' AND p.product='signal'`,[user.id]);
    return {sub:user.id,name:user.name,email:user.email,email_verified:true,organizations:(await Promise.all(rows.map(async row=>await contractAllowed(sub,'signal',row.id)?row:null))).filter(Boolean)};
   }};
  },
 };
 const provider=new Provider(issuer,config);provider.proxy=process.env.NODE_ENV==='production';return provider;
}
