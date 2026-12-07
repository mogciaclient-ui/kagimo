import { randomInt } from 'node:crypto';
import { cookies } from 'next/headers';
import type { NextRequest } from 'next/server';
import { query } from './db';
export {origin,rpID,secure,hash,secret,HttpError,assert} from './core';
import {origin,rpID,secure,hash,secret,HttpError,assert} from './core';
export function numberChoices() {
 const number = randomInt(10,100); const choices = new Set([number]);
 while (choices.size < 3) choices.add(randomInt(10,100));
 return { number, candidates: [...choices].sort((a,b)=>a-b) };
}
export const cookieOptions = { httpOnly: true, secure, sameSite: 'strict' as const, path: '/' };
export async function setCookie(name: string, value: string, maxAge: number) { (await cookies()).set(name,value,{ ...cookieOptions,maxAge }); }
export async function browserSecret() {
 const jar = await cookies(); let value = jar.get('kg_browser')?.value;
 if (!value) { value = secret(); await setCookie('kg_browser',value,60*60*24); }
 return value;
}
export function sameOrigin(req: NextRequest) { assert(req.headers.get('origin') === origin, 'この操作の送信元を確認できません',403); }
// Cloud Run is the only trusted ingress. Do not deploy directly with user-controlled forwarding headers.
export function ip(req: NextRequest) { return req.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() || 'local'; }
export async function rateLimit(key: string, limit: number, seconds: number) {
 const { rows } = await query(`INSERT INTO rate_limits(key,reset_at) VALUES($1,now()+make_interval(secs=>$2))
 ON CONFLICT(key) DO UPDATE SET count=CASE WHEN rate_limits.reset_at<now() THEN 1 ELSE rate_limits.count+1 END,
 reset_at=CASE WHEN rate_limits.reset_at<now() THEN now()+make_interval(secs=>$2) ELSE rate_limits.reset_at END RETURNING count`,[hash(key),seconds]);
 assert(rows[0].count<=limit,'操作が多すぎます 少し待ってからお試しください',429);
}
export function deviceName(ua: string) {
 const os = /iPhone/.test(ua)?'iPhone':/iPad/.test(ua)?'iPad':/Android/.test(ua)?'Android':/Windows/.test(ua)?'Windows':/Mac/.test(ua)?'Mac':'端末';
 const browser = /Edg\//.test(ua)?'Edge':/Chrome/.test(ua)?'Chrome':/Safari/.test(ua)?'Safari':/Firefox/.test(ua)?'Firefox':'ブラウザ';
 return `${os}・${browser}`;
}
export async function audit(action: string, userId?: string, target?: string, org?: string, req?: NextRequest) {
 await query('INSERT INTO audit_logs(action,user_id,target,organization_id,ip,user_agent) VALUES($1,$2,$3,$4,$5,$6)',[action,userId||null,target||null,org||null,req?ip(req):null,req?.headers.get('user-agent')||null]);
}
export async function session(admin = false, fresh = false) {
 const token = (await cookies()).get('kg_session')?.value;
 assert(token,'ログインしてください',401);
 const {rows} = await query<{id:string;user_id:string;credential_id:string;name:string;email:string;auth_at:Date;last_seen_at:Date;created_at:Date}>(`SELECT s.*,u.name,u.email FROM sessions s JOIN users u ON u.id=s.user_id
 JOIN credentials c ON c.id=s.credential_id
 WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND c.revoked_at IS NULL AND u.status='active'
 AND (s.kind='mobile' OR (s.last_seen_at>now()-interval '2 hours' AND s.created_at>now()-interval '12 hours'))`,[hash(token)]);
 const s=rows[0]; assert(s,'セッションの有効期限が切れました もう一度ログインしてください',401);
 const membership = (await query(`SELECT m.*,o.name AS organization_name,o.auth_policy FROM memberships m JOIN organizations o ON o.id=m.organization_id
 WHERE m.user_id=$1 AND m.status='active' AND o.status='active' ORDER BY m.is_admin DESC LIMIT 1`,[s.user_id])).rows[0];
 assert(membership,'利用できる会社がありません 管理者にお問い合わせください',403);
 if(admin) {
  assert(membership.is_admin,'管理者だけが利用できます',403);
  assert(Date.now()-new Date(s.last_seen_at).getTime()<30*60*1000 && Date.now()-new Date(s.auth_at).getTime()<4*60*60*1000,'管理画面の認証が切れました もう一度本人確認してください',401);
 }
 if(fresh) assert(Date.now()-new Date(s.auth_at).getTime()<10*60*1000,'この操作にはもう一度本人確認が必要です',401);
 await query('UPDATE sessions SET last_seen_at=now() WHERE id=$1',[s.id]);
 return { ...s, membership };
}
export async function createSession(userId: string, credentialId: string, ua: string, kind: 'mobile'|'pc') {
 const token=secret();
 await query(`INSERT INTO sessions(token_hash,user_id,credential_id,device_name,kind,expires_at) VALUES($1,$2,$3,$4,$5,now()+make_interval(secs=>$6))`,[hash(token),userId,credentialId,deviceName(ua),kind,kind==='mobile'?2592000:43200]);
 await setCookie('kg_session',token,kind==='mobile'?2592000:43200);
 return {token};
}
