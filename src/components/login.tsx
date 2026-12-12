'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {AuthSupport} from './auth-support';
import {Brand,Mark} from './brand';
import {AuthFrame} from './auth-frame';
import {api,errorMessage} from '@/lib/client';
type RequestData={id:string;number:number;qr:string;expiresAt:string;product:string;returnDomain?:string};
export function Login({intent='service',forceReauth=false,expectedProduct,initialMethod,service}:{intent?:'account'|'service'|'staff';forceReauth?:boolean;expectedProduct?:'milqa';initialMethod?:'qr'|'pc';service?:{name:string;returnDomain:string}}){
 const [tab,setTab]=useState<'qr'|'pc'>(initialMethod||(intent!=='service'?'pc':'qr'));const [request,setRequest]=useState<RequestData|null>(null);
 const [status,setStatus]=useState('pending');const [seconds,setSeconds]=useState(60);const [error,setError]=useState('');const [busy,setBusy]=useState(false);
 const [checkingSession,setCheckingSession]=useState(intent==='staff'&&!forceReauth);
 const continuation=useRef<Promise<{redirect:string}>|null>(null);
 useEffect(()=>{
  if(intent!=='staff'||forceReauth)return;
  let active=true;
  continuation.current??=api<{redirect:string}>('login/staff',{});
  void continuation.current.then(result=>{if(active)window.location.replace(result.redirect);})
   .catch(()=>{if(active)setCheckingSession(false);});
  return()=>{active=false;};
 },[intent,forceReauth]);
 const creating=useRef(false);const mounted=useRef(true);
 const create=useCallback(async()=>{
  if(creating.current)return;creating.current=true;setError('');setStatus('pending');setRequest(null);
  try{const data=await api<RequestData>('login/create',expectedProduct?{product:expectedProduct}:{});if(mounted.current){setRequest(data);setSeconds(60);}}
  catch(e){if(mounted.current)setError(errorMessage(e));}finally{creating.current=false;}
 },[expectedProduct]);
 useEffect(()=>{mounted.current=true;if(intent==='service'&&initialMethod!=='pc')void create();return()=>{mounted.current=false;};},[create,intent,initialMethod]);
 useEffect(()=>{
  if(!request)return;let cancelled=false;let timer:ReturnType<typeof setTimeout>;
  const poll=async()=>{
   try{
    const data=await api<{status:string}>(`login/status?id=${request.id}`);if(cancelled)return;setStatus(data.status);
    if(data.status==='approved'){
     const result=await api<{redirect:string}>('login/redeem',{id:request.id});if(!cancelled){setStatus('completed');window.location.assign(result.redirect);}return;
    }
    // Another tab can supersede this request. Never create a new QR here:
    // otherwise both tabs invalidate and recreate one another indefinitely.
    if(data.status==='expired')return;
    if(['denied','completed'].includes(data.status))return;
   }catch(e){if(!cancelled)setError(errorMessage(e));}
   if(!cancelled)timer=setTimeout(poll,2000);
  };
  timer=setTimeout(poll,1500);const countdown=setInterval(()=>setSeconds(Math.max(0,Math.ceil((new Date(request.expiresAt).getTime()-Date.now())/1000))),1000);
  return()=>{cancelled=true;clearTimeout(timer);clearInterval(countdown);};
 },[request,create]);
 async function direct(){setBusy(true);setError('');try{
  const {startAuthentication}=await import('@/lib/passkeys');const options=await api('login/options',{intent,...(expectedProduct?{product:expectedProduct}:{})});
  const response=await startAuthentication({optionsJSON:options});const result=await api<{redirect:string}>('login/verify',{response});window.location.assign(result.redirect);
 }catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
 const product=request?.product||service?.name||'確認中';
 if(checkingSession)return <AuthFrame centered><h1>管理画面へ移動しています</h1><p role="status">このブラウザの本人確認を確認しています</p></AuthFrame>;
 return <main className="reference-login">
  <section className="reference-sidebar" aria-labelledby="login-title">
   <header className="reference-brand"><Brand/></header>
   <div className="reference-intro">
    <div className="reference-product">{intent==='staff'?'MOGCIA社員専用':intent==='account'?'マイページ':'ログイン先：'} <strong>{intent!=='service'?'kagimo.':product}</strong></div>
    <h1 id="login-title">{intent!=='service'?<>{intent==='staff'?'MOGCIAの管理画面を':'マイページを'}<br/>開く</>:tab==='pc'?<><span>パスキーで</span><span>本人確認</span></>:<><span>スマホで読み取って</span><span>ログイン</span></>}</h1>
    <p>{intent==='staff'?'社員として登録されたkagimo. IDで本人確認します':intent!=='service'?'登録済みのパスキーで本人確認すると、ご自身の端末やログイン履歴を確認できます':tab==='pc'?'登録済みのPCのパスキーやセキュリティキーで本人確認します。完了すると元のツールでログインできます':'パスワードは使いません 表示されたQRをスマホで読み取り、顔認証・指紋・PINなどで本人確認すると、このPCでログインできます'}</p>
   </div>
   <img className="reference-watermark" src="/logo.svg" alt="" aria-hidden="true"/>
   <p className="reference-return">{(request?.returnDomain||service?.returnDomain)?`${request?.returnDomain||service?.returnDomain} に戻ります`:'このPCでログインを完了します'}</p>
  </section>
  <section className="reference-workspace" aria-label="ログイン">
   <div className="reference-content">
    {tab==='qr'?<section id="qr-login" aria-labelledby="qr-title">
     <h2 id="qr-title">ログイン用のQR</h2>
     {status==='denied'?<div className="reference-state" role="status"><span className="status-icon" aria-hidden="true">!</span><h3>ログインできませんでした</h3><p>スマホで拒否されたか、番号が一致しませんでした</p><button className="primary" onClick={create}>もう一度QRを表示</button></div>
      :status==='expired'?<div className="reference-state" role="status"><span className="status-icon" aria-hidden="true">!</span><h3>このQRは利用できなくなりました</h3><p>有効期限が切れたか、別のタブで新しいQRが表示されました。ログインするタブを1つにして、QRを表示し直してください。</p><button className="primary" onClick={create}>新しいQRを表示</button></div>
      :status==='completed'?<div className="reference-state" role="status"><Mark type="check"/><h3>ログインしました</h3><p>ログイン先へ移動しています</p></div>
      :<div className="reference-qr-grid">
       <div className="reference-qr">{request?<img src={request.qr} width="330" height="330" alt="登録済みのスマホで読み取るログイン用QRコード"/>:<div className="reference-loading"><div className="loading-mark"/><span>{error?'QRを表示できませんでした':'QRを準備しています'}</span></div>}</div>
       <div className="reference-number">
        <h3>確認用の番号</h3><strong aria-label={request?`確認用の番号 ${request.number}`:'確認用の番号を準備しています'}>{request?.number??'—'}</strong>
        <p>この2桁の番号を、QRを読み取ったスマホに入力してください</p>
        <div className="reference-expiry"><div className="reference-expiry-track" aria-hidden="true"><div style={{width:`${seconds/60*100}%`}}/></div><p>残り {Math.floor(seconds/60)}:{(seconds%60).toString().padStart(2,'0')}　期限が切れたらQRを表示し直してください</p></div>
        {status==='scanned'?<p className="reference-scanned" role="status">スマホで本人確認してください</p>:null}
       </div>
      </div>}
     <ol className="reference-steps"><li><span aria-hidden="true">1</span>スマホの標準カメラでQRを読み取る</li><li><span aria-hidden="true">2</span>PCに出ている2桁の番号を入力する</li><li><span aria-hidden="true">3</span>顔認証・指紋・PINなどで承認する</li></ol>
    </section>:<section className="reference-pc" id="pc-login" aria-labelledby="pc-title"><h2 id="pc-title">{intent!=='service'?'登録した端末で本人確認':'このPCで本人確認'}</h2><div className="reference-pc-inner"><div className="large-mark"><Mark/></div><h3>{intent==='staff'?'社員として登録されたkagimo. IDで本人確認します':intent!=='service'?'登録済みのパスキー':'PCのパスキー・セキュリティキー'}</h3><p>{intent!=='service'?<>顔認証・指紋など、この端末に登録した<br/>パスキーで本人確認します</>:<>Touch ID・Windows Hello、または登録済みの<br/>セキュリティキーで本人確認します</>}</p><button className="primary" onClick={direct} disabled={busy}>{busy?'本人確認しています…':'パスキーでログイン'}<Mark type="arrow"/></button><p className="tiny">{intent!=='service'?<>登録したときと同じパスキーをお使いください<br/>利用できない場合はヘルプをご確認ください</>:<>会社で許可されている場合に利用できます<br/>共有PCではセキュリティキーをお使いください</>}</p></div></section>}
    {error?<div className="error" role="alert">{error}{!request&&tab==='qr'?<button onClick={create}>再試行</button>:null}</div>:null}
    <footer className="reference-footer">{intent==='service'?<button className="reference-pc-link" onClick={()=>{setTab(tab==='qr'?'pc':'qr');setError('');if(tab==='pc'&&!request)void create();}} aria-controls={tab==='qr'?'pc-login':'qr-login'}>{tab==='qr'?'このPCで認証する（PCのパスキー・セキュリティキー）':'QRコードでログインする'}</button>:null}<div className="reference-secured"><span>Secured by</span><Brand small/></div></footer><AuthSupport/>
   </div>
  </section>
 </main>;
}
