import {query} from './db';
type DB={query:(sql:string,values?:unknown[])=>Promise<{rows:any[];rowCount:number|null}>};
// The QR secret/status is validated by the caller. Derive scope from the stored
// login request, never a browser-supplied company or an arbitrary first membership.
// Ambiguous multi-company events remain personal, as do events without membership.
export async function recordLoginQrReuseReport(requestId:string,ip:string,userAgent:string,db:DB={query}){
 const result=await db.query(`INSERT INTO audit_logs(action,user_id,target,organization_id,ip,user_agent)
 SELECT 'security.qr_reuse_reported',l.user_id,'login:'||l.id,
  (SELECT CASE WHEN count(DISTINCT o.id)=1 THEN min(o.id::text)::uuid ELSE NULL END
   FROM memberships m JOIN organizations o ON o.id=m.organization_id
   JOIN product_roles p ON p.membership_id=m.id AND p.product=l.product_id
   WHERE m.user_id=l.user_id AND m.status='active' AND o.status='active'),$2,$3
 FROM login_requests l WHERE l.id=$1 AND l.status IN ('approved','completed') AND l.user_id IS NOT NULL
 RETURNING id`,[requestId,ip,userAgent]);
 if(result.rowCount!==1)throw Error('Used login QR is no longer available');
}
