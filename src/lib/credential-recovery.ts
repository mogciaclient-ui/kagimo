import {revokeExternalUserGrants} from './external-access';
import type {PoolClient} from 'pg';

// Call inside the same transaction that creates the replacement invitation.
export async function revokeAuthentication(db:PoolClient,userId:string){
 await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[userId]);
 await revokeExternalUserGrants(db as any,userId);
 await db.query('UPDATE credentials SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL',[userId]);
 await db.query('UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL',[userId]);
 await db.query('UPDATE staff_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL',[userId]);
 await db.query('DELETE FROM staff_exchanges WHERE user_id=$1',[userId]);
 await db.query('UPDATE product_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL',[userId]);
 await db.query("UPDATE login_requests SET status='denied' WHERE user_id=$1 AND status IN ('pending','scanned','approved')",[userId]);
 await db.query('DELETE FROM device_enrollments WHERE user_id=$1',[userId]);
 await db.query('DELETE FROM enrollment_transfers WHERE invitation_id IN (SELECT id FROM invitations WHERE reset_user_id=$1)',[userId]);
 await db.query("DELETE FROM webauthn_challenges WHERE context->>'userId'=$1 OR context->>'invitationId' IN (SELECT id::text FROM invitations WHERE reset_user_id=$1::uuid)",[userId]);
 await db.query("DELETE FROM oidc_store WHERE payload->>'accountId'=$1 OR payload->>'grantId' IN (SELECT id FROM oidc_store WHERE payload->>'accountId'=$1)",[userId]);
 await db.query('UPDATE invitations SET revoked_at=now() WHERE reset_user_id=$1 AND used_at IS NULL',[userId]);
}
