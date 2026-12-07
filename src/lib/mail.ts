import {getPool} from './db';
import type {OutboundMail} from './mail-delivery';
import {deliverQueuedMail} from './mail-delivery';
import { HttpError } from './core';
import { query } from './db';
export function escapeHtml(value: string) { return value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!)); }
export function invitationMessage(name:string,organization:string,link:string){return {
 subject:`${organization} から kagimo. への招待`,
 html:`<h1>kagimo.</h1><p>${escapeHtml(name)} さん</p><p>${escapeHtml(organization)} から招待が届きました</p><p><a href="${escapeHtml(link)}">端末を登録する</a></p><p>リンクの有効期限は72時間です PCで開いて、表示されるQRをスマホで読み取ってください</p>`
};}
export async function sendInvitation(email: string, name: string, organization: string, link: string, destinations:{staff?:boolean;signal?:boolean;recovery?:boolean}={}) {
 if(!process.env.RESEND_API_KEY) throw new HttpError(503,'招待メールの送信設定がまだ完了していません');
 const message=invitationMessage(name,organization,link);
 if(destinations.recovery){message.subject=`${organization} から kagimo. の鍵の再登録`;message.html+='<p>紛失した端末を含む、古い鍵とkagimoのログイン状態を停止しました 新しいスマホでこのメールの「端末を登録する」を開き、パスキーを登録してください</p><p>Signalは管理者が新しい端末の登録を確認してから再開します この復旧に心当たりがない場合は、会社の管理者へすぐに連絡してください</p>'; }
 if(destinations.staff)message.html+='<p>登録後は、次のページから利用できます</p><ul><li><a href="https://admin.kagimo.app/">kagimo. の社員管理画面</a></li>'+(destinations.signal?'<li><a href="https://signal-tool.com/kagimo">Signalへログイン</a></li>':'')+'</ul>';
 if(destinations.signal&&!destinations.staff)message.html+='<p>登録後は、<a href="https://signal-tool.com/">Signal.</a>の「QRコードでログイン」から利用できます</p>';
 const mail=(await query<OutboundMail>("INSERT INTO mail_outbox(recipient,subject,html,delivery_status) VALUES($1,$2,$3,'sending') RETURNING id,recipient,subject,html",[email,message.subject,message.html])).rows[0];
 const sent=await deliverQueuedMail(await getPool(),mail,undefined,true);
 if(!sent)throw new HttpError(502,'招待メールを送信できませんでした 時間をおいて再招待してください');
}
export async function queueSecurityNotice(userId: string|undefined, subject: string) {
 if(!userId) return;
 const {rows}=await query(`SELECT DISTINCT u.email FROM users u WHERE u.id=$1 OR u.id IN
 (SELECT a.user_id FROM memberships a JOIN memberships m ON m.organization_id=a.organization_id WHERE m.user_id=$1 AND a.is_admin AND a.status='active')`,[userId]);
 for(const row of rows) await query('INSERT INTO mail_outbox(recipient,subject,html) VALUES($1,$2,$3)',[row.email,subject,`<p>${escapeHtml(subject)}</p><p>kagimo. のログイン履歴を確認してください</p>`]);
}
