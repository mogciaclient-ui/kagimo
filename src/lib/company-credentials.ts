import type {PoolClient} from 'pg';
import {assert} from './core';

// Credentials identify a person globally; a company cannot revoke another
// company's access or manage employee credentials through company permissions.
export async function authorizeCompanyCredentialChange(db:PoolClient,userId:string,organizationId:string){
 await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[userId]);
 const allowed=await db.query(`SELECT 1 FROM memberships m WHERE m.user_id=$1 AND m.organization_id=$2
  AND NOT EXISTS(SELECT 1 FROM memberships other WHERE other.user_id=m.user_id AND other.organization_id<>$2)
  AND NOT EXISTS(SELECT 1 FROM staff f WHERE f.user_id=m.user_id)`,[userId,organizationId]);
 assert(allowed.rowCount,'複数の会社に所属する方やMOGCIA社員の鍵は、会社の管理画面から変更できません',403);
}
