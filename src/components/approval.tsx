'use client';
import {useEffect,useState} from 'react';
import {api,errorMessage} from '@/lib/client';
import {authFailure,type AuthFailure} from '@/lib/auth-screen';
import {AuthFrame,AuthSymbol,BiometricIcon} from './auth-frame';
import {AuthErrorScreen} from './auth-error';
import {useUrlFragment} from '@/lib/use-url-fragment';
type Scan={product:string;domain:string|null;device:string;location:string;createdAt:string;expiresAt:string};
export function Approval({id}:{id:string}){
 const fragment=useUrlFragment();
 const [token,setToken]=useState(''),[data,setData]=useState<Scan|null>(null),[failure,setFailure]=useState<AuthFailure|null>(null);
 const [error,setError]=useState(''),[number,setNumber]=useState(''),[busy,setBusy]=useState(false),[done,setDone]=useState(false),[denied,setDenied]=useState(false);
 useEffect(()=>{
  if(fragment===null)return;
  setData(null);setFailure(null);setNumber('');setError('');setDone(false);setDenied(false);
  const value=fragment;setToken(value);
  if(!value){setFailure({kind:'invalid',message:'QRをもう一度読み取ってください'});return;}
  let active=true;
  api<Scan>('login/scan',{id,token:value}).then(d=>{if(active)setData(d);}).catch(e=>{if(active)setFailure(authFailure(e));});
  return()=>{active=false;};
 },[id,fragment]);
 useEffect(()=>{
  if(!data||busy||done||denied||failure)return;
  const timer=setTimeout(()=>setFailure({kind:'qr-expired'}),Math.max(0,new Date(data.expiresAt).getTime()-Date.now()));
  return()=>clearTimeout(timer);
 },[data,busy,done,denied,failure]);
 async function approve(){
  if(busy||!/^\d{2}$/.test(number))return;
  setBusy(true);setError('');
  try{
   const options=await api('login/options',{id,token,number});
   const {startAuthentication}=await import('@/lib/passkeys');
   const response=await startAuthentication({optionsJSON:options});
   await api('login/verify',{response});setDone(true);
  }catch(e){
   const next=authFailure(e);
   if(['qr-expired','qr-used','login-denied'].includes(next.kind))setFailure(next);
   else setError(errorMessage(e));
  }finally{setBusy(false);}
 }
 async function deny(){
  setBusy(true);setError('');
  try{await api('login/deny',{id,token});setDenied(true);}catch(e){setFailure(authFailure(e));}finally{setBusy(false);}
 }
 if(failure)return <AuthErrorScreen failure={failure} proof={failure.kind==='qr-used'?{context:'login',id,token}:undefined}/>;
 if(done||denied)return <AuthFrame centered><section className="auth-error-message" role="status"><AuthSymbol success={done}/><h1>{done?'ログインを承認しました':'ログインを拒否しました'}</h1><p>{done?'PCでログイン処理が完了するまでお待ちください':'この要求は無効になりました'}</p></section><div className="auth-bottom"><p className="auth-footnote">この画面は閉じてかまいません</p></div></AuthFrame>;
 const created=data?new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',hour:'numeric',minute:'2-digit',hour12:false}).format(new Date(data.createdAt)):'';
 return <AuthFrame><h1>目の前のPCを確認してください</h1><p className="auth-description">自分で操作しているPCのQRを読み取った場合だけ、承認してください</p>
  {data?<><section className="auth-info" aria-label="ログインの詳細"><span className="auth-info-label">ログイン先</span><strong className="auth-service-name">{data.product}</strong><span className="auth-service-domain">{data.domain||'接続先のドメインは未設定です'}</span><dl className="auth-details"><div><dt>端末</dt><dd>{data.device}</dd></div><div><dt>場所</dt><dd>{data.location}</dd></div><div><dt>時刻</dt><dd>{created} のログイン要求</dd></div></dl></section>
   <p className="auth-approval-warning">メールやチャットで届いたQRは承認しないでください。承認すると、QRを表示したPCにあなたのアカウントでログインできます。</p>
   <form className="auth-approval-form" onSubmit={event=>{event.preventDefault();void approve();}}>
   <div className="auth-number-field"><label htmlFor="approval-number">PCに表示されている2桁の番号を入力</label><input id="approval-number" className="auth-number-input" type="text" inputMode="numeric" autoComplete="off" pattern="[0-9]{2}" minLength={2} maxLength={2} required value={number} onChange={event=>setNumber(event.target.value.normalize('NFKC').replace(/[^0-9]/g,'').slice(0,2))} disabled={busy} aria-describedby="approval-number-help"/><p id="approval-number-help">目の前のPCの番号を入力してください。番号が確認できなければ、下の「心当たりがない・取り消す」を押してください。</p></div>
   {error?<p className="auth-inline-error" role="alert">{error}</p>:null}
   <div className="auth-bottom auth-approval-actions"><button type="submit" className="auth-primary" disabled={!/^\d{2}$/.test(number)||busy}><BiometricIcon/>{busy?'本人確認しています…':'本人確認してログイン'}</button><button type="button" className="auth-danger" onClick={deny} disabled={busy}>心当たりがない・取り消す</button></div></form>
  </>:<p className="auth-loading" role="status">要求を確認しています…</p>}
 </AuthFrame>;
}
