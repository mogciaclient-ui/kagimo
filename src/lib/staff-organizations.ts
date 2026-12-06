import {query} from './db';
import {assert} from './core';
import {staffScope,type StaffIdentity} from './staff-policy';
export async function staffOrganization(staff:StaffIdentity,id:string){
 const scope=staffScope(staff);
 const org=(await query(`SELECT o.* FROM organizations o WHERE o.id=$1 AND ($2::text[] IS NULL OR EXISTS(SELECT 1 FROM subscriptions s WHERE s.organization_id=o.id AND s.product_id=ANY($2)) OR EXISTS(SELECT 1 FROM organization_contract_integrations v WHERE v.organization_id=o.id AND v.product_id=ANY($2)))`,[id,scope])).rows[0];
 assert(org,'会社が見つかりません',404);return org;
}
