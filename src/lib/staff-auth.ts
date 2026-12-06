import {staffScope,type StaffIdentity} from './staff-policy';
import {cookies} from 'next/headers';
import {query} from './db';
import {assert,hash,origin,secret,HttpError} from './core';
export const adminOrigin=process.env.ADMIN_ORIGIN||(process.env.NODE_ENV==='production'?'https://admin.kagimo.app':origin);
export async function staffSession(write=false,fresh=false,touch=true){
 const jar=await cookies(),token=jar.get('kg_staff')?.value;assert(token,'MOGCIA社員の本人確認が必要です',401);
 const s=(await query<StaffIdentity&{id:string;name:string;email:string}>(`SELECT s.*,u.name,u.email,f.role,f.products FROM staff_sessions s JOIN staff f ON f.user_id=s.user_id JOIN users u ON u.id=s.user_id JOIN credentials c ON c.id=s.credential_id
 WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND f.status='active' AND f.role IN ('owner','manager','support','viewer') AND u.status='active' AND c.revoked_at IS NULL AND s.last_seen_at>now()-interval '30 minutes' AND s.created_at>now()-interval '4 hours' AND s.auth_at>now()-interval '4 hours'`,[hash(token)])).rows[0];
 assert(s,'管理画面を利用できません もう一度本人確認してください',401);staffScope(s);assert(!write||s.role==='owner','この操作はownerだけが実行できます',403);
 if(fresh&&Date.now()-new Date(s.auth_at).getTime()>600000)throw new HttpError(403,'もう一度本人確認してください','STAFF_REAUTH_REQUIRED');
 if(touch)await query('UPDATE staff_sessions SET last_seen_at=now() WHERE id=$1',[s.id]);return s;
}
export async function staffRedirect(userId:string,credentialId:string,authAt:Date=new Date()){
 assert(Number.isFinite(authAt.getTime())&&authAt.getTime()<=Date.now()+5000&&Date.now()-authAt.getTime()<600000,'もう一度本人確認してください',401);
 const employee=(await query<StaffIdentity>("SELECT * FROM staff WHERE user_id=$1 AND status='active' AND role IN ('owner','manager','support','viewer')",[userId])).rows[0];assert(employee,'この管理画面は利用できません',403);staffScope(employee);
 const token=secret();await query('INSERT INTO staff_exchanges(token_hash,user_id,credential_id,auth_at) VALUES($1,$2,$3,$4)',[hash(token),userId,credentialId,authAt]);
 return `${adminOrigin}/staff#token=${token}`;
}
