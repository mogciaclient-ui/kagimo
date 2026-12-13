import {query} from './db';
import {assert,hash} from './core';
import {signalAccess,type SignalOrganizationAccess} from './signal-access';
type Choice={organizationId:string;userId:string;sessionId:string};
// Use the existing expiring provider store; selections never become user-editable claims.
export async function saveSignalCompany(uid:string,token:string,organizationId:string){
 const interaction=(await query("SELECT payload FROM oidc_store WHERE model='Interaction' AND id=$1 AND expires_at>now()",[uid])).rows[0]?.payload;
 assert(interaction?.params?.client_id===(process.env.SIGNAL_CLIENT_ID||'signal')&&interaction?.params?.redirect_uri===process.env.SIGNAL_REDIRECT_URI,'Signalのログイン要求を確認してください',403);
 const s=(await query(`SELECT s.id,s.user_id FROM sessions s JOIN users u ON u.id=s.user_id JOIN credentials c ON c.id=s.credential_id AND c.user_id=s.user_id WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND s.auth_at>now()-interval '60 seconds' AND c.revoked_at IS NULL AND u.status='active'`,[hash(token)])).rows[0];
 assert(s,'本人確認の有効期限が切れました。Signalからやり直してください',403);
 const access=await signalAccess(s.user_id);
 assert(access?.organizations.some(o=>o.id===organizationId),'この会社のSignalを利用できません',403);
 await query(`INSERT INTO oidc_store(model,id,payload,expires_at) VALUES('SignalCompanyChoice',$1,$2,now()+interval '60 seconds') ON CONFLICT(model,id) DO UPDATE SET payload=EXCLUDED.payload,expires_at=EXCLUDED.expires_at`,[uid,JSON.stringify({organizationId,userId:s.user_id,sessionId:s.id})]);
 return {redirect:`/interaction/${encodeURIComponent(uid)}/finish`};
}
export async function selectedSignalCompany(uid:string,userId:string,sessionId:string,organizations:SignalOrganizationAccess[]){
 const choice=(await query("SELECT payload FROM oidc_store WHERE model='SignalCompanyChoice' AND id=$1 AND expires_at>now()",[uid])).rows[0]?.payload as Choice|undefined;
 if(choice){
  assert(choice.userId===userId&&choice.sessionId===sessionId,'ログイン要求が変わりました。やり直してください',403);
  const organization=organizations.find(o=>o.id===choice.organizationId);
  assert(organization,'選択した会社の利用権限がなくなりました',403);return organization;
 }
 return organizations.length===1?organizations[0]:null;
}
export async function bindSignalCompanyGrant(grantId:string,userId:string,organizationId:string){
 await query(`INSERT INTO oidc_store(model,id,payload,expires_at) VALUES('SignalCompanyGrant',$1,$2,now()+interval '12 hours')`,[grantId,JSON.stringify({userId,organizationId})]);
}
export async function signalGrantClaims(userId:string,grantId:string|undefined){
 if(!grantId)return null;
 const binding=(await query("SELECT payload FROM oidc_store WHERE model='SignalCompanyGrant' AND id=$1 AND expires_at>now()",[grantId])).rows[0]?.payload;
 if(!binding||binding.userId!==userId)return null;
 const access=await signalAccess(userId);if(!access)return null;
 const organization=access.organizations.find(o=>o.id===binding.organizationId);if(!organization)return null;
 return {sub:access.user.id,name:access.user.name,email:access.user.email,email_verified:true,organizations:[organization],...(access.operator?{platform_role:'owner'}:{})};
}
