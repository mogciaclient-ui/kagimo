import {query,transaction,closeDatabase} from '../src/lib/db';
const [userId,confirmation]=process.argv.slice(2);
if(!/^[a-f\d-]{36}$/i.test(userId||'')||confirmation!=='--confirm-owner')throw new Error('Usage: node --import tsx scripts/bootstrap-staff.ts EXISTING_USER_UUID --confirm-owner');
try{await transaction(async db=>{
 await db.query('LOCK TABLE staff IN SHARE ROW EXCLUSIVE MODE');
 if((await db.query("SELECT 1 FROM staff WHERE role='owner' AND status='active'")).rowCount)throw new Error('An owner already exists; use the staff console');
 if(!(await db.query("SELECT 1 FROM users u JOIN credentials c ON c.user_id=u.id WHERE u.id=$1 AND u.status='active' AND c.revoked_at IS NULL",[userId])).rowCount)throw new Error('An active, registered kagimo user is required');
 await db.query("INSERT INTO staff(user_id,role) VALUES($1,'owner') ON CONFLICT(user_id) DO UPDATE SET role='owner',status='active'",[userId]);
 await db.query("INSERT INTO audit_logs(action,user_id,target,after_value) VALUES('staff.owner_bootstrapped',$1::uuid,$1::uuid::text,$2)",[userId,JSON.stringify({role:'owner',source:'operator-cli'})]);
});console.log('Initial staff owner registered');}finally{await closeDatabase();}
