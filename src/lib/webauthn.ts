import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { cookies } from 'next/headers';
import { query, transaction } from './db';
import { assert, hash, browserSecret, rpID, origin, setCookie, audit, HttpError } from './security';
import { queueSecurityNotice } from './mail';

export async function saveChallenge(challenge: string, purpose: string, context: Record<string,unknown>) {
 const {rows}=await query('INSERT INTO webauthn_challenges(browser_hash,challenge,purpose,context) VALUES($1,$2,$3,$4) RETURNING id',[hash(await browserSecret()),challenge,purpose,JSON.stringify(context)]);
 await setCookie('kg_challenge',rows[0].id,300);
}
export async function consumeChallenge(purpose: string) {
 const jar=await cookies(); const id=jar.get('kg_challenge')?.value;
 assert(id && jar.get('kg_browser')?.value,'認証の準備ができていません もう一度お試しください');
 const {rows}=await query('DELETE FROM webauthn_challenges WHERE id=$1 AND browser_hash=$2 AND purpose=$3 AND expires_at>now() RETURNING *',[id,hash(jar.get('kg_browser')!.value),purpose]);
 assert(rows[0],'認証の期限が切れました もう一度お試しください'); return rows[0];
}
export async function registrationOptions(invitationToken: string, transferToken: string, pc: boolean) {
 const invitation=await lookupInvitation(invitationToken,transferToken);
 assert(!pc || invitation.auth_policy==='all','この会社ではスマホでの登録のみ許可されています',403);
 const existing=(await query('SELECT * FROM users WHERE email=$1',[invitation.email])).rows[0];
 // Linking another organization or resetting credentials must be done by a verified administrator.
 assert(!existing || invitation.reset_user_id===existing.id,'このメールは登録済みです 管理者に鍵の再設定を依頼してください',409);
 const userId=existing?.id||crypto.randomUUID();
 const options=await generateRegistrationOptions({rpName:'kagimo.',rpID,userName:invitation.email,userDisplayName:invitation.name,
 userID:new TextEncoder().encode(userId),attestationType:'none',authenticatorSelection:{residentKey:'required',userVerification:'required'},
 supportedAlgorithmIDs:[-7,-257]});
 await saveChallenge(options.challenge,'register',{invitationId:invitation.id,transferId:invitation.transfer_id||null,userId,pc});
 return options;
}
export async function lookupInvitation(token: string, transfer: string) {
 assert(token || transfer,'招待リンクが見つかりません',404);
 const {rows}=await query<{id:string;name:string;email:string;organization_id:string;organization_name:string;organization_status:string;auth_policy:string;roles:Record<string,string>;reset_user_id:string|null;transfer_id:string|null;transfer_expires_at:Date;transfer_used_at:Date|null;used_at:Date|null;expires_at:Date;revoked_at:Date|null}>(`SELECT i.*,o.name AS organization_name,o.auth_policy,o.status AS organization_status,
 t.id AS transfer_id,t.expires_at AS transfer_expires_at,t.used_at AS transfer_used_at FROM invitations i
 JOIN organizations o ON o.id=i.organization_id LEFT JOIN enrollment_transfers t ON t.invitation_id=i.id
 WHERE ((i.token_hash=$1 AND $2='') OR t.token_hash=$2) LIMIT 1`,[hash(token),transfer?hash(transfer):'']);
 const invitation=rows[0];
 if(!invitation)throw new HttpError(404,'招待リンクを確認できません 管理者にお問い合わせください','INVITATION_INVALID');
 const details={organization:invitation.organization_name as string};
 if(invitation.revoked_at||invitation.organization_status!=='active')throw new HttpError(410,'この招待は取り消されています 管理者にお問い合わせください','INVITATION_REVOKED',details);
 if(invitation.used_at||transfer&&invitation.transfer_used_at)throw new HttpError(410,'この招待はすでに使われています','QR_USED',details);
 if(new Date(invitation.expires_at).getTime()<=Date.now())throw new HttpError(410,'招待の有効期限が切れました','INVITATION_EXPIRED',details);
 if(transfer&&new Date(invitation.transfer_expires_at).getTime()<=Date.now())throw new HttpError(410,'登録用QRの有効期限が切れました','ENROLLMENT_QR_EXPIRED',details);
 return {...invitation,transfer_id:transfer?invitation.transfer_id:null};
}
export async function finishRegistration(response: RegistrationResponseJSON, device: string) {
 const challenge=await consumeChallenge('register');
 const verification=await verifyRegistrationResponse({response,expectedChallenge:challenge.challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true});
 assert(verification.verified && verification.registrationInfo,'本人確認に失敗しました',403);
 const {credential}=verification.registrationInfo;
 const context=challenge.context;
 const result=await transaction(async db=>{
  // Recovery and enrollment take the user lock before invitation/credential locks.
  await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[context.userId]);
  const {rows}=await db.query(`SELECT i.*,o.auth_policy,o.name AS organization_name,o.status AS organization_status FROM invitations i JOIN organizations o ON o.id=i.organization_id
  WHERE i.id=$1 FOR UPDATE OF i`,[context.invitationId]);
  const i=rows[0];
  if(!i)throw new HttpError(404,'この招待を確認できません','INVITATION_INVALID');
  const details={organization:i.organization_name as string};
  if(i.revoked_at||i.organization_status!=='active')throw new HttpError(410,'この招待は取り消されています','INVITATION_REVOKED',details);
  if(i.used_at)throw new HttpError(410,'この招待はすでに使われています','QR_USED',details);
  if(new Date(i.expires_at).getTime()<=Date.now())throw new HttpError(410,'招待の有効期限が切れました','INVITATION_EXPIRED',details);
  if(i.reset_user_id)assert((await db.query("SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.user_id=$1 AND m.organization_id=$2 AND m.status='active' AND u.status='active'",[i.reset_user_id,i.organization_id])).rowCount,'停止中のアカウントは再招待で有効化できません',403);
  assert(!context.pc || i.auth_policy==='all','登録方法が許可されていません',403);
  if(context.transferId) {
   const transfer=await db.query('UPDATE enrollment_transfers SET used_at=now() WHERE id=$1 AND invitation_id=$2 AND used_at IS NULL AND expires_at>now() RETURNING id',[context.transferId,i.id]);
   if(!transfer.rowCount)throw new HttpError(410,'登録用QRの有効期限が切れました','ENROLLMENT_QR_EXPIRED',details);
  }
  await db.query(`INSERT INTO users(id,name,email) VALUES($1,$2,$3) ON CONFLICT(email) DO NOTHING`,[context.userId,i.name,i.email]);
  const user=(await db.query('SELECT * FROM users WHERE email=$1 FOR UPDATE',[i.email])).rows[0];
  assert(user.id===context.userId && user.status==='active','このアカウントは登録できません',403);
  const member=(await db.query(`INSERT INTO memberships(organization_id,user_id,is_admin) VALUES($1,$2,$3)
  ON CONFLICT(organization_id,user_id) DO UPDATE SET status=memberships.status WHERE memberships.status='active' RETURNING id`,[i.organization_id,user.id,i.is_admin])).rows[0];
  assert(member,'停止中の所属には登録できません',403);
  // Reset invitations restore the key only, never permissions from an old snapshot.
  if(!i.reset_user_id)for(const [product,role] of Object.entries(i.roles)) await db.query(`INSERT INTO product_roles(membership_id,product,role) VALUES($1,$2,$3)
  ON CONFLICT(membership_id,product) DO UPDATE SET role=EXCLUDED.role`,[member.id,product,role]);
  if((await db.query("SELECT to_regclass('contract_members') AS name")).rows[0]?.name)await db.query("INSERT INTO contract_members(contract_id,user_id,role) SELECT s.id,$1,r.role FROM subscriptions s JOIN product_roles r ON r.membership_id=$2 AND r.product=s.product_id WHERE s.organization_id=$3 AND s.status<>'ended' ON CONFLICT DO NOTHING",[user.id,member.id,i.organization_id]);
  const c=(await db.query(`INSERT INTO credentials(user_id,credential_id,public_key,sign_count,transports,device_name) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
  [user.id,credential.id,Buffer.from(credential.publicKey),credential.counter,JSON.stringify(credential.transports||[]),device.slice(0,100)])).rows[0];
  await db.query('UPDATE invitations SET used_at=now() WHERE id=$1',[i.id]);
  await db.query('INSERT INTO audit_logs(action,user_id,organization_id) VALUES($1,$2,$3)',['credential.registered',user.id,i.organization_id]);
  return {userId:user.id,credentialId:c.id,kind:context.pc?'pc' as const:'mobile' as const};
 });
 return result;
}
export async function authenticationOptions(context: Record<string,unknown>) {
 const options=await generateAuthenticationOptions({rpID,userVerification:'required'});
 await saveChallenge(options.challenge,'authenticate',context);return options;
}
export async function finishAuthentication(response: AuthenticationResponseJSON, expectedOrigin: string = origin) {
 const challenge=await consumeChallenge('authenticate');
 const {rows}=await query(`SELECT c.*,u.status FROM credentials c JOIN users u ON u.id=c.user_id WHERE c.credential_id=$1 AND c.revoked_at IS NULL AND u.status='active'`,[response.id]);
 const c=rows[0]; assert(c,'この鍵は登録されていないか、停止されています',403);
 // A row lock makes counter checking and updating safe under simultaneous assertions.
 const result=await transaction(async db=>{
  const row=(await db.query('SELECT * FROM credentials WHERE id=$1 AND revoked_at IS NULL FOR UPDATE',[c.id])).rows[0];
  assert(row,'この鍵は停止されています',403);
  const checked=await verifyAuthenticationResponse({response,expectedChallenge:challenge.challenge,expectedOrigin,expectedRPID:rpID,requireUserVerification:true,
   credential:{id:row.credential_id,publicKey:new Uint8Array(row.public_key),counter:0,transports:row.transports}});
  assert(checked.verified,'本人確認に失敗しました',403);
  const next=checked.authenticationInfo.newCounter;
  const suspicious=Number(row.sign_count)>0 && next<=Number(row.sign_count);
  await db.query('UPDATE credentials SET sign_count=GREATEST(sign_count,$2),last_used_at=now() WHERE id=$1',[c.id,next]);
  return {suspicious,verifiedAt:new Date()};
 });
 if(result.suspicious) { await audit('credential.counter_warning',c.user_id,c.id);await queueSecurityNotice(c.user_id,'登録された鍵の利用回数に変化がありました'); }
 return {userId:c.user_id as string,credentialId:c.id as string,context:challenge.context,verifiedAt:result.verifiedAt};
}
