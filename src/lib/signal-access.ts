import {query} from './db';
import {signalLoginAllowed} from './signal-login-policy';
export type SignalOrganizationAccess={id:string;name:string;role:'owner'|'editor'|'approver'|'viewer';access?:'operator'};
export async function signalAccess(subject:string,db:{query:(sql:string,values?:unknown[])=>Promise<{rows:any[];rowCount:number|null}>}={query},env:NodeJS.ProcessEnv=process.env){
 const user=(await db.query("SELECT id,name,email FROM users WHERE id=$1 AND status='active'",[subject])).rows[0];if(!user)return null;
 const staff=(await db.query('SELECT role,status,products FROM staff WHERE user_id=$1',[subject])).rows[0];
 if(staff&&staff.status!=='active')return null;
 const state=(await db.query('SELECT a.enabled,a.sync_status,f.status AS staff_status FROM signal_login_access a LEFT JOIN staff f ON f.user_id=a.user_id WHERE a.user_id=$1',[subject])).rows[0];
 if(state?!(state.enabled&&state.sync_status==='ready'&&(!state.staff_status||state.staff_status==='active')):!signalLoginAllowed(subject,env))return null;
 const operator=env.SIGNAL_OPERATOR_ACCESS_ENABLED==='1'&&staff?.role==='owner'&&Array.isArray(staff.products)&&staff.products.length===0;
 const {rows}=await db.query(`SELECT o.id,o.name,CASE WHEN $2 THEN 'owner' ELSE p.role END AS role FROM organizations o
 LEFT JOIN memberships m ON m.organization_id=o.id AND m.user_id=$1 AND m.status='active'
 LEFT JOIN product_roles p ON p.membership_id=m.id AND p.product='signal'
 WHERE o.status='active' AND (p.product='signal' OR ($2 AND (
 EXISTS(SELECT 1 FROM organization_contract_integrations ci WHERE ci.organization_id=o.id AND ci.product_id='signal')
 OR EXISTS(SELECT 1 FROM subscriptions s WHERE s.organization_id=o.id AND s.product_id='signal'))))
 AND ((NOT o.contracts_managed AND NOT EXISTS(SELECT 1 FROM organization_contract_integrations ci WHERE ci.organization_id=o.id AND ci.product_id='signal') AND NOT EXISTS(SELECT 1 FROM contract_integrations ci WHERE ci.product_id='signal' AND ci.enabled))
 OR EXISTS(SELECT 1 FROM subscriptions s WHERE s.organization_id=o.id AND s.product_id='signal' AND s.status IN ('active','trial') AND s.starts_on<=(now() AT TIME ZONE 'Asia/Tokyo')::date AND (s.ends_on IS NULL OR s.ends_on>=(now() AT TIME ZONE 'Asia/Tokyo')::date))) ORDER BY o.name,o.id`,[subject,operator]);
 if(!rows.length)return null;
 return {user,operator,organizations:rows.map(o=>({...o,...(operator?{access:'operator' as const}:{})})) as SignalOrganizationAccess[]};
}
