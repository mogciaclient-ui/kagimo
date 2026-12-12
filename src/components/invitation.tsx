'use client';
import {useEffect,useState} from 'react';
import {Brand} from './brand';
import {AuthSupport} from './auth-support';
import {api} from '@/lib/client';
import {authFailure,automaticDeviceName,minuteClock,timeRemaining,type AuthFailure} from '@/lib/auth-screen';
import {AuthFrame,AuthSymbol,BiometricIcon} from './auth-frame';
import {AuthErrorScreen} from './auth-error';
import {useUrlFragment} from '@/lib/use-url-fragment';
type Invite={name:string;email:string;organization:string;roles:Record<string,string>;policy:string};
type Tokens={token:string;transfer:string};
type Transfer={qr:string;expiresAt:string};
const productNames:Record<string,string>={milqa:'milqa.',signal:'Signal.',selmo:'selmo.',roomly:'Roomly'};
export function Invitation(){
 const fragment=useUrlFragment();
 const [tokens,setTokens]=useState<Tokens>({token:'',transfer:''}),[info,setInfo]=useState<Invite|null>(null),[transfer,setTransfer]=useState<Transfer|null>(null);
 const [mobile,setMobile]=useState(false),[pc,setPc]=useState(false),[busy,setBusy]=useState(false),[done,setDone]=useState(false),[completedElsewhere,setCompletedElsewhere]=useState(false);
 const [failure,setFailure]=useState<AuthFailure|null>(null),[device,setDevice]=useState(''),[seconds,setSeconds]=useState(300),[guide,setGuide]=useState('');
 useEffect(()=>{
  if(fragment===null)return;
  setInfo(null);setTransfer(null);setFailure(null);setPc(false);setDone(false);setCompletedElsewhere(false);setGuide('');
  const params=new URLSearchParams(fragment);
  const t={token:params.get('token')||'',transfer:params.get('transfer')||''};setTokens(t);
  const isMobile=/iPhone|iPad|Android/.test(navigator.userAgent);setMobile(isMobile);setDevice(automaticDeviceName());
  let active=true;
  api<Invite>('invitation/info',t).then(async d=>{
   if(!active)return;setInfo(d);
   if(!isMobile&&t.token){const q=await api<Transfer>('invitation/transfer',t);if(active){setTransfer(q);setSeconds(timeRemaining(q.expiresAt));}}
  }).catch(e=>{if(active)setFailure(authFailure(e));});
  return()=>{active=false;};
 },[fragment]);
 useEffect(()=>{
  if(mobile||pc||!tokens.token||done||failure)return;
  let stopped=false;let timer:ReturnType<typeof setTimeout>;
  async function poll(){
   try{const d=await api<{completed:boolean}>('invitation/status',tokens);if(!stopped&&d.completed){setCompletedElsewhere(true);setDone(true);return;}}catch{}
   if(!stopped)timer=setTimeout(poll,3000);
  }
  timer=setTimeout(poll,3000);return()=>{stopped=true;clearTimeout(timer);};
 },[tokens,mobile,pc,done,failure]);
 useEffect(()=>{
  if(!transfer||done)return;
  const timer=setInterval(()=>setSeconds(timeRemaining(transfer.expiresAt)),1000);
  return()=>clearInterval(timer);
 },[transfer,done]);
 async function refreshTransfer(){
  setBusy(true);setFailure(null);
  try{const q=await api<Transfer>('invitation/transfer',tokens);setTransfer(q);setSeconds(timeRemaining(q.expiresAt));}catch(e){setFailure(authFailure(e));}finally{setBusy(false);}
 }
 async function register(){
  if(!device.trim())return;
  setBusy(true);setFailure(null);setGuide('');
  try{
   const options=await api('register/options',{...tokens,pc});
   const {startRegistration}=await import('@/lib/passkeys');
   const response=await startRegistration({optionsJSON:options});
   await api('register/verify',{response,deviceName:device.trim()});setDone(true);
  }catch(e){setFailure(authFailure(e,true));}finally{setBusy(false);}
 }
 function alternative(){
  if(pc){setPc(false);setFailure(null);return;}
  setGuide('招待メールをPCで開き、「スマホを使えない場合」からPCのパスキーかセキュリティキーで登録してください 会社で許可されている場合に利用できます');
 }
 if(failure)return <AuthErrorScreen failure={failure} proof={failure.kind==='qr-used'?{context:'invitation',...tokens}:undefined}
  onRetry={failure.kind==='register-failed'?register:undefined} onAlternate={failure.kind==='register-failed'&&info?.policy==='all'?alternative:undefined}
  alternateLabel={pc?'スマホで登録する':'スマホを使わずに登録する'} guide={guide}/>;
 if(done)return <AuthFrame centered><section className="auth-error-message" role="status"><AuthSymbol success/><h1>{completedElsewhere?'スマホの登録が完了しました':'登録できました'}</h1><p>{completedElsewhere?'このPCではまだログインしていません マイページを開くには、登録したパスキーでこのPCの本人確認をしてください':'PCのQRを読むだけでログインできます'}</p></section><div className="auth-bottom"><a className="auth-primary" href={completedElsewhere?'/login?intent=account':'/account'}>{completedElsewhere?'このPCでログインする':'マイページへ'}</a></div></AuthFrame>;
 if(!info)return <AuthFrame><p className="auth-loading" role="status">招待を確認しています…</p></AuthFrame>;
 if(!mobile&&!pc)return <main className="reference-login reference-invitation"><section className="reference-sidebar" aria-labelledby="invitation-title">
  <header className="reference-brand"><Brand/></header><div className="reference-intro"><div className="reference-product">{info.organization} からの招待</div><h1 id="invitation-title">スマホを鍵として<br/>登録します</h1><p>表示されたQRをスマホで読み取ると、登録の画面がスマホで開きます スマホに会社のメールを入れる必要はありません</p></div><img className="reference-watermark" src="/logo.svg" alt="" aria-hidden="true"/><p className="reference-return">{info.name} さん（{info.email}）</p>
 </section><section className="reference-workspace" aria-label="端末の登録"><div className="reference-content"><h2>登録用のQR</h2><div className="reference-qr-grid">
  <div className="reference-qr">{transfer&&seconds>0?<img src={transfer.qr} width="330" height="330" alt="スマホで端末を登録するためのQRコード"/>:transfer?<div className="reference-loading"><AuthSymbol/><p>登録用QRの有効期限が切れました</p><button className="primary" onClick={refreshTransfer} disabled={busy}>QRを表示し直す</button></div>:<div className="reference-loading" role="status"><div className="loading-mark"/>QRを準備しています</div>}</div>
  <div className="reference-number reference-qr-description"><h3>このQRについて</h3><p>5分で切れて、1回だけ使えます この画面はほかの人に見せないでください</p><div className="reference-expiry"><div className="reference-expiry-track" aria-hidden="true"><div style={{width:`${seconds/300*100}%`}}/></div><p>残り {minuteClock(seconds)}</p></div></div>
 </div><ol className="reference-steps"><li><span aria-hidden="true">1</span>スマホの標準カメラでQRを読み取る</li><li><span aria-hidden="true">2</span>会社名と自分の名前を確認する</li><li><span aria-hidden="true">3</span>顔認証か指紋で登録する</li></ol><footer className="reference-footer reference-invitation-footer">{info.policy==='all'?<button className="reference-pc-link" onClick={()=>setPc(true)}>スマホを使えない場合（このPCかセキュリティキーで登録）</button>:null}<div className="reference-secured"><span>Secured by</span><Brand small/></div></footer><AuthSupport/></div></section></main>;
 return <AuthFrame><h1>{pc?'このPCを鍵として登録します':'このスマホを鍵として登録します'}</h1><p className="auth-description">{pc?'次からは、このPCのパスキーやセキュリティキーでログインできます パスワードは作りません':'次からは、PCのQRを読んで本人確認するだけでログインできます パスワードは作りません'}</p>
  <section className="auth-info auth-invitation-info" aria-label="招待の内容"><span className="auth-info-label">招待した会社</span><strong className="auth-organization-name">{info.organization}</strong><dl className="auth-details"><div><dt>名前</dt><dd>{info.name}</dd></div><div><dt>メール</dt><dd>{info.email}</dd></div><div><dt>使えるサービス</dt><dd className="auth-products">{Object.keys(info.roles).map(product=><span key={product}>{productNames[product]||product}</span>)}</dd></div></dl></section>
  <div className="auth-device-field"><label htmlFor="device-name">この端末の名前</label><input id="device-name" value={device} onChange={e=>setDevice(e.target.value)} required maxLength={100} autoComplete="off"/><p>この端末を見分ける名前です</p></div>
  <div className="auth-bottom"><button className="auth-primary" onClick={register} disabled={busy||!device.trim()}><BiometricIcon/>{busy?'パスキーを作成しています…':'この端末を登録'}</button>{pc?<button className="auth-text-button" onClick={()=>setPc(false)}>スマホで登録する</button>:null}<p className="auth-footnote">心当たりのない招待なら、登録せずに閉じてください</p></div>
 </AuthFrame>;
}
