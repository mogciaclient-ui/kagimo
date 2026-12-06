'use client';
import {useState} from 'react';
import {AuthFrame,AuthSymbol} from './auth-frame';
import {api,errorMessage} from '@/lib/client';
import type {AuthFailure} from '@/lib/auth-screen';
type Proof={context:'login'|'invitation';id?:string;token?:string;transfer?:string};
export function AuthErrorScreen({failure,onRetry,onAlternate,alternateLabel='スマホを使わずに登録する',proof,guide,footer}:{failure:AuthFailure;onRetry?:()=>void;onAlternate?:()=>void;alternateLabel?:string;proof?:Proof;guide?:string;footer?:string}){
 const [reporting,setReporting]=useState(false),[reported,setReported]=useState(false),[reportError,setReportError]=useState('');
 const titles={
  'qr-expired':'QRの有効期限が切れました','qr-used':'このQRはもう使われています','invite-expired':'招待の有効期限が切れました',
  'enrollment-expired':'登録用QRの有効期限が切れました','register-failed':'登録できませんでした','login-denied':'ログインを承認できませんでした','invalid':'この要求を確認できませんでした',
 };
 const descriptions={
  'qr-expired':'PCの画面に出ている新しいQRを、もう一度読み取ってください',
  'qr-used':'1つのQRは1回しか使えません 自分で使った覚えがない場合は、管理者に知らせてください',
  'invite-expired':'招待は72時間で切れます 会社の管理者に、もう一度招待を送ってもらってください',
  'enrollment-expired':'登録用QRは5分で切れます QRを表示した元の端末で表示し直し、もう一度読み取ってください',
  'register-failed':failure.message||'パスキーを作成できませんでした 端末の画面ロックと登録方法を確認して、もう一度お試しください',
  'login-denied':failure.message||'このログイン要求は無効になりました PCで新しいQRを表示してください',
  'invalid':failure.message||'正しいリンクから開き直してください 解決しない場合は管理者にお問い合わせください',
 };
 async function report(){if(!proof)return;setReporting(true);setReportError('');try{await api('security/report',proof);setReported(true);}catch(error){setReportError(errorMessage(error));}finally{setReporting(false);}}
 return <AuthFrame centered><section className="auth-error-message" aria-labelledby="auth-error-title"><AuthSymbol danger={failure.kind==='qr-used'}/><h1 id="auth-error-title">{titles[failure.kind]}</h1><p role="alert">{descriptions[failure.kind]}</p></section><div className="auth-bottom auth-error-bottom">
  {failure.kind==='qr-used'&&proof?<><button className="auth-primary" onClick={report} disabled={reporting||reported}>{reported?'管理者向けの履歴に記録しました':reporting?'記録しています…':'管理者に知らせる'}</button><p className="auth-footnote">知らせると、管理者のログイン履歴に表示されます</p></>:null}
  {onRetry?<button className="auth-primary" onClick={onRetry}>もう一度試す</button>:null}
  {onAlternate?<button className="auth-secondary" onClick={onAlternate}>{alternateLabel}</button>:null}
  {guide?<p className="auth-footnote auth-guide" role="status">{guide}</p>:null}
  {failure.kind==='register-failed'?<p className="auth-footnote">iOS／iPadOS 16.4以降のSafari、Android 10以降の更新済みChromeを案内基準としています<br/><a href="/help#passkey-support">対応環境・設定を確認する</a></p>:null}
  {failure.kind==='qr-expired'?<p className="auth-footnote">QRは60秒で切れます</p>:null}
  {failure.kind==='enrollment-expired'?<p className="auth-footnote">登録用QRは5分で切れます</p>:null}
  {failure.kind==='invite-expired'&&failure.organization?<p className="auth-footnote">招待した会社：{failure.organization}</p>:null}
  {footer?<p className="auth-footnote">{footer}</p>:null}
  {reportError?<p className="auth-inline-error" role="alert">{reportError}</p>:null}
  {reported?<p className="auth-footnote" role="status">ご報告を記録しました</p>:null}
 </div></AuthFrame>;
}
