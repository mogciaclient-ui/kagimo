import Provider, {errors} from 'oidc-provider';
import type { AdapterPayload, Configuration } from 'oidc-provider';
import {query} from './db';
import {externalClient,externalClaims,externalAccess} from './external-access';
import {verifyClientSecret} from './integration-security';
import {signalAccess} from './signal-access';
import {optionalUpmoClient,upmoAccess,upmoClaims} from './upmo-identity';
import {optionalMilqaClient,milqaAccess,milqaClaims} from './milqa-identity';
export class PostgresAdapter {
 constructor(private model:string){}
 async upsert(id:string,payload:AdapterPayload,expiresIn:number){await query(`INSERT INTO oidc_store(model,id,payload,expires_at) VALUES($1,$2,$3,now()+make_interval(secs=>$4))
 ON CONFLICT(model,id) DO UPDATE SET payload=EXCLUDED.payload,expires_at=EXCLUDED.expires_at`,[this.model,id,JSON.stringify(payload),expiresIn||86400]);}
 async find(id:string){
  if(this.model==='Client'){
   const c=await externalClient(id);if(!c)return undefined;
   return {client_id:c.client_id,client_secret:`kgsha256:${c.client_secret_hash}`,redirect_uris:c.redirect_uris,response_types:['code'],grant_types:['authorization_code','refresh_token'],token_endpoint_auth_method:'client_secret_basic',scope:c.scopes,id_token_signed_response_alg:'RS256',...(c.backchannel_logout_uri?{backchannel_logout_uri:c.backchannel_logout_uri,backchannel_logout_session_required:false}:{})};
  }
  return (await query(`SELECT payload FROM oidc_store WHERE model=$1 AND id=$2 AND expires_at>now()`,[this.model,id])).rows[0]?.payload;
 }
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
 const milqa=optionalMilqaClient();
 const upmo=optionalUpmoClient();
 const config:Configuration={
  adapter:PostgresAdapter,
  clients:[{client_id:clientId,redirect_uris:[redirect],response_types:['code'],grant_types:['authorization_code','refresh_token'],token_endpoint_auth_method:'none',application_type:'web'},...(milqa?[milqa]:[]),...(upmo?[upmo]:[])],
  cookies:{keys:process.env.OIDC_COOKIE_KEYS.split(','),long:{secure:issuer.startsWith('https:'),httpOnly:true,sameSite:'lax'},short:{secure:issuer.startsWith('https:'),httpOnly:true,sameSite:'lax'}},
  jwks:JSON.parse(process.env.OIDC_JWKS),
  features:{devInteractions:{enabled:false},revocation:{enabled:true},backchannelLogout:{enabled:true},...(milqa?{claimsParameter:{enabled:true}}:{})},
  pkce:{required:()=>true},
  scopes:['openid','profile','email','offline_access',...(milqa?['milqa']:[])],
  issueRefreshToken:(_ctx,client,code)=>client.clientId!==upmo?.client_id&&client.clientId!==milqa?.client_id&&code.scope?.split(' ').includes('offline_access')===true,
  rotateRefreshToken:true,
  claims:{openid:['sub','auth_time','org_id','org_name','role'],profile:['name','organizations','platform_role'],email:['email','email_verified'],...(milqa?{milqa:['milqa','role']}:{} )},
  ttl:{AccessToken:(_ctx,_token,client)=>milqa && client.clientId===milqa.client_id?3600:600,IdToken:(_ctx,_token,client)=>milqa && client.clientId===milqa.client_id?3600:600,RefreshToken:43200,AuthorizationCode:60,Interaction:600,Session:43200,Grant:43200},
  routes:{authorization:'/oidc/auth',token:'/oidc/token',userinfo:'/oidc/me',jwks:'/oidc/jwks',end_session:'/oidc/session/end',revocation:'/oidc/token/revocation'},
  interactions:{url:(_ctx,interaction)=>`/interaction/${interaction.uid}`},
  async findAccount(_ctx,sub,token) {
   const external=await externalClient(_ctx.oidc.client?.clientId||'');
   if(_ctx.oidc.client?.clientId.startsWith('kg-')&&!external)return undefined;
   if(external){
    if(!(await externalAccess(sub,external.client_id)).length)return undefined;
    return {accountId:sub,async claims(){const claims=await externalClaims(sub,external.client_id,token?.grantId||_ctx.oidc.grant?.jti||'');if(!claims)throw new errors.InvalidGrant('Contract access revoked');return claims;}};
   }
   if(upmo&&_ctx.oidc.client?.clientId===upmo.client_id){
    if(!await upmoAccess(sub))return undefined;
    return {accountId:sub,async claims(){
     const current=await upmoClaims(sub,token?.grantId||_ctx.oidc.grant?.jti);
     if(!current)throw new errors.InvalidGrant('upmo access or verified ceremony is no longer valid');
     return current;
    }};
   }
   if(milqa&&_ctx.oidc.client?.clientId===milqa.client_id){
    if(!await milqaAccess(sub))return undefined;
    return {accountId:sub,async claims(){
     const current=await milqaClaims(sub,token?.grantId||_ctx.oidc.grant?.jti);
     if(!current)throw new errors.InvalidGrant('milqa access or verified ceremony is no longer valid');
     return current;
    }};
   }
   // Preserve the existing Signal account/claim path verbatim.

   const access=await signalAccess(sub);if(!access)return undefined;
   return {accountId:access.user.id,async claims(){
    const current=await signalAccess(sub);
    if(!current)return {sub,organizations:[]};
    return {sub:current.user.id,name:current.user.name,email:current.user.email,email_verified:true,organizations:current.organizations,...(current.operator?{platform_role:'owner'}:{})};
   }};
  },
 };
 const provider=new Provider(issuer,config);provider.proxy=process.env.NODE_ENV==='production';
 const compare=provider.Client.prototype.compareClientSecret;
 provider.Client.prototype.compareClientSecret=async function(actual:string){
  if(this.clientSecret?.startsWith('kgsha256:')){const client=await externalClient(this.clientId);return Boolean(client&&verifyClientSecret(actual,client.client_secret_hash));}
  return compare.call(this,actual);
 };
 return provider;
}
