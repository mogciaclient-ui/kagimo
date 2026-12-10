import {passkeyErrorMessage} from './passkey-errors';
export class ApiError extends Error {
 constructor(message:string,public status:number,public code?:string,public details?:{organization?:string}){super(message);this.name='ApiError';}
}
export async function api<T=any>(path:string,body?:unknown):Promise<T>{
 const res=await fetch(`/api/${path}`,{method:body===undefined?'GET':'POST',headers:body===undefined?undefined:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),cache:'no-store'});
 const data=await res.json();if(!res.ok)throw new ApiError(data.error||'処理を完了できませんでした',res.status,data.code,data.details);return data;
}
export function errorMessage(error:unknown){return passkeyErrorMessage(error)||(error instanceof Error?error.message:'もう一度お試しください');}
export const date=(value:string|null)=>value?new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(value)):'—';
export const actionLabel:Record<string,string>={'staff.credential_recovery':'紛失した鍵を停止・復旧','security.qr_reuse_reported':'使用済みQRの報告','login.completed':'ログイン成功','login.direct':'パスキーでログイン','login.approved':'スマホで承認','login.expired':'有効期限切れ','login.not_me':'心当たりのないログイン','login.number_mismatch':'番号が不一致','invitation.sent':'招待メールを送信','credential.registered':'端末を登録','credential.added':'端末を追加','credential.revoked':'端末を停止','credential.reset':'鍵をリセット','credential.counter_warning':'鍵の利用回数を確認','member.suspended':'メンバーを停止','member.active':'メンバーを再開','session.revoked':'セッションを終了','policy.updated':'認証方法を変更'};

export const staffAction:Record<string,string>={'staff.signal_workspace_failed':'Signalの作業場所の接続失敗','staff.signal_workspace_connected':'Signalの作業場所を接続','staff.customer_created':'お客さまの利用者を作成','staff.customer_signal_changed':'お客さまのSignal設定を変更','staff.customer_invited':'お客さまを招待','staff.credential_recovery':'社員の鍵を停止・復旧','staff.role_updated':'社員の権限を変更','staff.employee_invited':'社員を招待','staff.employee_reinvited':'社員の招待を再送','staff.signal_identity_changed':'Signalの対応付けを変更','staff.signal_viewed':'Signalの状況を閲覧','staff.subscription_updated':'契約・上限を変更','staff.subscription_state':'契約の状態を変更','staff.plan_updated':'プランを変更','staff.changed':'社員の権限を変更','staff.admin_reinvited':'管理者を再招待','staff.organization_created':'会社を追加','staff.organization_updated':'会社情報を変更','staff.organization_viewed':'会社を閲覧','staff.organizations_viewed':'会社一覧を閲覧','staff.audit_viewed':'操作の記録を閲覧','staff.list_viewed':'社員一覧を閲覧'};
