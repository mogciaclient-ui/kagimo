'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
type QR={id:string;qr:string;number:number;expiresAt:string};
export function NativeKagimoLogin({endpoint,onSuccess,successPath='/',buttonClass='primary'}:{endpoint:string;onSuccess?:()=>void|Promise<void>;successPath?:string;buttonClass?:string}){
 const [qr,setQR]=useState<QR|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[status,setStatus]=useState(''),[remaining,setRemaining]=useState(60);
 const mounted=useRef(true),generation=useRef(0),starting=useRef<Promise<QR>|null>(null),popup=useRef<Window|null>(null),popupState=useRef(''),complete=useRef(false),success=useRef(onSuccess);success.current=onSuccess;
 const call=useCallback(async(body:unknown)=>{const response=await fetch(endpoint,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store'});const data=await response.json();if(!response.ok)throw Error(data.error||'本人確認を完了できませんでした');return data;},[endpoint]);
 const done=useCallback(async()=>{if(complete.current)return;complete.current=true;setStatus('本人確認できました。ログインしています…');try{if(success.current)await success.current();else window.location.assign(successPath);}catch{complete.current=false;setError('ログイン後の画面を開けませんでした。もう一度お試しください。');}},[successPath]);
 const startQR=useCallback(async()=>{
  const current=++generation.current;setError('');setStatus('QRを準備しています…');setBusy(true);setQR(null);complete.current=false;
  starting.current??=call({action:'qr'}) as Promise<QR>;
  try{const result=await starting.current;if(mounted.current&&current===generation.current){setQR(result);setStatus('スマホでQRを読み取り、PCの2桁の番号を入力してください');}}
  catch(e){if(mounted.current&&current===generation.current){setError(e instanceof Error?e.message:'QRを表示できませんでした');setStatus('');}}
  finally{starting.current=null;if(mounted.current&&current===generation.current)setBusy(false);}
 },[call]);
 useEffect(()=>{mounted.current=true;void startQR();return()=>{mounted.current=false;generation.current++;popup.current?.close();};},[startQR]);
 useEffect(()=>{
  if(!qr)return;let stopped=false;let timer:ReturnType<typeof setTimeout>;
  const poll=async()=>{try{
   const result=await call({action:'poll',id:qr.id});if(stopped||!mounted.current)return;
   if(result.status==='complete'){await done();return;}
   if(result.status==='expired'||result.status==='denied'){setQR(null);setStatus('');setError(result.status==='denied'?'このログインは取り消されました。':'QRの有効期限が切れました。表示し直してください。');return;}
   if(result.status==='scanned')setStatus('スマホで本人確認してください');timer=setTimeout(()=>void poll(),1500);
  }catch(e){if(!stopped&&mounted.current){setQR(null);setStatus('');setError(e instanceof Error?e.message:'本人確認を確認できませんでした');}}};
  timer=setTimeout(()=>void poll(),1500);return()=>{stopped=true;clearTimeout(timer);};
 },[qr,call,done]);
 useEffect(()=>{if(!qr)return;const tick=()=>setRemaining(Math.max(0,Math.ceil((Date.parse(qr.expiresAt)-Date.now())/1000)));tick();const timer=setInterval(tick,1000);return()=>clearInterval(timer);},[qr]);
 useEffect(()=>{
  const receive=(event:MessageEvent)=>{if(event.origin!==window.location.origin||event.source!==popup.current||event.data?.type!=='kagimo:login'||!popupState.current||event.data.state!==popupState.current)return;popupState.current='';popup.current=null;setBusy(false);if(event.data.ok)void done();else{setStatus('');setError('本人確認を完了できませんでした。PCの認証をやり直してください。');}};
  window.addEventListener('message',receive);return()=>window.removeEventListener('message',receive);
 },[done]);
 async function pc(){
  if(busy)return;const child=window.open('about:blank',`kagimo-${Date.now()}`,'popup,width=500,height=740');
  if(!child){setError('認証ウィンドウを開けませんでした。ポップアップを許可するか、スマホのQRで認証してください。');return;}
  generation.current++;setQR(null);setError('');setBusy(true);setStatus('小さな認証ウィンドウでパスキーを使ってください');popup.current=child;complete.current=false;
  try{const result=await call({action:'popup'});if(!mounted.current){child.close();return;}popupState.current=result.state;child.location.replace(result.url);
   const started=Date.now();const timer=setInterval(()=>{if(popup.current!==child||!mounted.current){clearInterval(timer);return;}if(child.closed||Date.now()-started>180000){clearInterval(timer);child.close();popup.current=null;popupState.current='';setBusy(false);setStatus('');setError('認証が完了する前にウィンドウを閉じたか、有効期限が切れました。もう一度お試しください。');}},500);
  }catch(e){child.close();popup.current=null;setBusy(false);setStatus('');setError(e instanceof Error?e.message:'認証ウィンドウを開けませんでした');}
 }
 return <section aria-label="スマホまたはPCで本人確認" style={{display:'grid',gap:14,textAlign:'center',width:'100%',minWidth:0}}>
  {qr?<><img src={qr.qr} alt="スマホで本人確認するログイン用QRコード" width={240} height={240} style={{margin:'0 auto',maxWidth:'100%',height:'auto'}}/><p style={{margin:0}}>PCの確認番号 <strong aria-label={`確認番号 ${qr.number}`} style={{display:'block',fontSize:36,letterSpacing:6}}>{qr.number}</strong></p><small>残り{remaining}秒</small><button type="button" onClick={()=>void startQR()} disabled={busy}>QRを表示し直す</button></>:<button type="button" className={buttonClass} onClick={()=>void startQR()} disabled={busy}>スマホ用のQRを表示</button>}
  <p role="status" style={{margin:0}}>{status}</p><button type="button" className={buttonClass} disabled={busy} onClick={()=>void pc()}>このPCのパスキーで認証</button>
  {error?<p role="alert" style={{margin:0,color:'#a52222'}}>{error}</p>:null}<small>本人確認はkagimo.で行います。この画面のままログインできます。</small>
 </section>;
}
