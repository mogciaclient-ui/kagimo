import {transaction,closeDatabase} from '../src/lib/db';
const [product,actor,confirmation]=process.argv.slice(2);
if(product!=='signal'||!/^[a-f\d-]{36}$/i.test(actor||'')||confirmation!=='--confirm-cutover')throw new Error('Usage: enable-contracts.ts signal OWNER_USER_UUID --confirm-cutover');
try{await transaction(async db=>{
 if(!(await db.query("SELECT 1 FROM staff WHERE user_id=$1 AND role='owner' AND status='active'",[actor])).rowCount)throw new Error('Specify an active owner');
 const missing=await db.query(`SELECT DISTINCT m.organization_id FROM memberships m JOIN product_roles r ON r.membership_id=m.id WHERE r.product=$1 AND m.status='active' AND NOT EXISTS(SELECT 1 FROM subscriptions s WHERE s.organization_id=m.organization_id AND s.product_id=$1)`,[product]);
 if(missing.rowCount)throw new Error('Existing companies without migrated subscriptions remain');
 await db.query('UPDATE contract_integrations SET enabled=true WHERE product_id=$1',[product]);
 await db.query("INSERT INTO audit_logs(action,user_id,target,after_value) VALUES('staff.contracts_enabled',$1,$2,$3)",[actor,product,JSON.stringify({enabled:true})]);
});console.log('Contract authorization enabled');}finally{await closeDatabase();}
