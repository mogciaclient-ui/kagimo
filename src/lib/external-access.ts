import {query} from './db';
export type AccessDB={query:typeof query};
export async function externalAccess(userId:string,clientId:string,db:AccessDB={query},contractId?:string){
 const rows=(await db.query(`SELECT s.id AS contract_id,o.id AS org_id,o.name AS org_name,o.auth_policy,u.id AS sub,u.name,u.email,cm.role
 FROM oidc_clients c JOIN products p ON p.id=c.product_id JOIN subscriptions s ON s.product_id=p.id JOIN organizations o ON o.id=s.organization_id
 JOIN contract_members cm ON cm.contract_id=s.id JOIN users u ON u.id=cm.user_id JOIN memberships m ON m.organization_id=o.id AND m.user_id=u.id
 WHERE c.client_id=$2 AND cm.user_id=$1 AND p.status<>'suspended' AND p.connection_verified_at IS NOT NULL AND s.status IN ('active','trial') AND o.status='active' AND u.status='active' AND m.status='active'
 AND s.starts_on<=(now() AT TIME ZONE 'Asia/Tokyo')::date AND (s.ends_on IS NULL OR s.ends_on>=(now() AT TIME ZONE 'Asia/Tokyo')::date)
 AND ($3::uuid IS NULL OR s.id=$3) ORDER BY o.id`,[userId,clientId,contractId||null])).rows;
 return rows;
}
export async function externalClient(clientId:string){if(!clientId.startsWith('kg-'))return null;try{return (await query(`SELECT c.*,p.connection_type FROM oidc_clients c JOIN products p ON p.id=c.product_id WHERE c.client_id=$1 AND p.status<>'suspended' AND p.connection_verified_at IS NOT NULL`,[clientId])).rows[0];}catch(e){if((e as {code?:string}).code==='42P01')return null;throw e;}}
export async function externalClaims(userId:string,clientId:string,grantId:string){
 const grant=(await query(`SELECT g.contract_id FROM external_grants g JOIN sessions s ON s.id=g.session_id JOIN credentials c ON c.id=s.credential_id AND c.user_id=s.user_id
 WHERE g.grant_id=$1 AND g.client_id=$2 AND g.user_id=$3 AND s.revoked_at IS NULL AND s.expires_at>now() AND (s.kind='mobile' OR (s.last_seen_at>now()-interval '2 hours' AND s.created_at>now()-interval '12 hours')) AND c.revoked_at IS NULL`,[grantId,clientId,userId])).rows[0];
 if(!grant)return null;const access=(await externalAccess(userId,clientId,undefined,grant.contract_id))[0];if(!access)return null;const client=await externalClient(clientId);if(client?.connection_type==='gateway')await query("INSERT INTO audit_logs(action,user_id,organization_id,product_id,target) VALUES('staff.gateway_access',$1,$2,$3,$4)",[userId,access.org_id,client.product_id,grantId]);return {sub:access.sub,email:access.email,email_verified:true,name:access.name,org_id:access.org_id,org_name:access.org_name,role:access.role};
}
export async function revokeExternalGrants(db:{query:typeof query},contractId:string,userId?:string){
 await db.query(`INSERT INTO logout_jobs(client_id,user_id,grant_id,logout_uri) SELECT g.client_id,g.user_id,g.grant_id,c.backchannel_logout_uri FROM external_grants g JOIN oidc_clients c ON c.client_id=g.client_id WHERE g.contract_id=$1 AND ($2::uuid IS NULL OR g.user_id=$2) AND c.backchannel_logout_uri IS NOT NULL`,[contractId,userId||null]);
 await db.query(`DELETE FROM oidc_store WHERE id IN(SELECT grant_id FROM external_grants WHERE contract_id=$1 AND ($2::uuid IS NULL OR user_id=$2)) OR payload->>'grantId' IN(SELECT grant_id FROM external_grants WHERE contract_id=$1 AND ($2::uuid IS NULL OR user_id=$2))`,[contractId,userId||null]);
 await db.query('DELETE FROM external_grants WHERE contract_id=$1 AND ($2::uuid IS NULL OR user_id=$2)',[contractId,userId||null]);
}
export async function externalInteraction(uid:string|null|undefined){
 if(!uid)return null;const row=(await query("SELECT payload FROM oidc_store WHERE model='Interaction' AND id=$1 AND expires_at>now()",[uid])).rows[0];
 const client=await externalClient(row?.payload?.params?.client_id||'');return client&&client.redirect_uris.includes(row?.payload?.params?.redirect_uri)?client:null;
}
export async function revokeExternalUserGrants(db:{query:typeof query},userId:string,organizationId?:string){
 if(!(await db.query("SELECT to_regclass('external_grants') AS name")).rows[0]?.name)return;
 const grants=(await db.query('SELECT DISTINCT g.contract_id FROM external_grants g JOIN subscriptions s ON s.id=g.contract_id WHERE g.user_id=$1 AND ($2::uuid IS NULL OR s.organization_id=$2)',[userId,organizationId||null])).rows;
 for(const grant of grants)await revokeExternalGrants(db,grant.contract_id,userId);
}
