import { Resend } from 'resend';
import { HttpError } from './core';
import { query } from './db';
export function escapeHtml(value: string) { return value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!)); }
export async function sendInvitation(email: string, name: string, organization: string, link: string) {
 if(!process.env.RESEND_API_KEY) throw new HttpError(503,'招待メールの送信設定がまだ完了していません。');
 const {error}=await new Resend(process.env.RESEND_API_KEY).emails.send({from:process.env.MAIL_FROM||'kagimo. <noreply@kagimo.app>',to:email,
 subject:`${organization} から kagimo. への招待`,html:`<h1>kagimo.</h1><p>${escapeHtml(name)} さん</p><p>${escapeHtml(organization)} から招待が届きました。</p><p><a href="${escapeHtml(link)}">端末を登録する</a></p><p>リンクの有効期限は72時間です。PCで開いて、表示されるQRをスマホで読み取ってください。</p>`});
 if(error) throw new HttpError(502,'招待メールを送信できませんでした。時間をおいて再招待してください。');
}
export async function queueSecurityNotice(userId: string|undefined, subject: string) {
 if(!userId) return;
 const {rows}=await query(`SELECT DISTINCT u.email FROM users u WHERE u.id=$1 OR u.id IN
 (SELECT a.user_id FROM memberships a JOIN memberships m ON m.organization_id=a.organization_id WHERE m.user_id=$1 AND a.is_admin AND a.status='active')`,[userId]);
 for(const row of rows) await query('INSERT INTO mail_outbox(recipient,subject,html) VALUES($1,$2,$3)',[row.email,subject,`<p>${escapeHtml(subject)}</p><p>kagimo. のログイン履歴を確認してください。</p>`]);
}
