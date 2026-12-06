'use client';
import {useEffect,useState} from 'react';
import {api} from '@/lib/client';
import {authFailure,automaticDeviceName,type AuthFailure} from '@/lib/auth-screen';
import {AuthFrame,AuthSymbol,BiometricIcon} from './auth-frame';
import {AuthErrorScreen} from './auth-error';
export function AddDevice(){
 const [busy,setBusy]=useState(false),[done,setDone]=useState(false),[failure,setFailure]=useState<AuthFailure|null>(null),[device,setDevice]=useState('');
 useEffect(()=>{setDevice(automaticDeviceName());},[]);
 async function register(){
  if(!device.trim())return;setBusy(true);setFailure(null);
  try{const token=location.hash.slice(1);const options=await api('devices/options',{token});const {startRegistration}=await import('@/lib/passkeys');const response=await startRegistration({optionsJSON:options});await api('devices/verify',{response,deviceName:device.trim()});setDone(true);}catch(e){setFailure(authFailure(e,true));}finally{setBusy(false);}
 }
 if(failure)return <AuthErrorScreen failure={failure} onRetry={failure.kind==='register-failed'?register:undefined}/>;
 if(done)return <AuthFrame centered><section className="auth-error-message" role="status"><AuthSymbol success/><h1>元の端末で、追加を許可</h1><p>この端末の登録を準備しました QRを表示した元の端末に戻り、追加を許可してください 許可が済むまで、この鍵ではログインできません</p></section><div className="auth-bottom"><a className="auth-secondary" href="/login?intent=account">ログイン画面へ</a></div></AuthFrame>;
 return <AuthFrame><h1>この端末を鍵として追加します</h1><p className="auth-description">この端末にパスキーを作成した後、登録済みの端末で追加を許可してください</p><div className="auth-device-field"><label htmlFor="device-name">この端末の名前</label><input id="device-name" value={device} onChange={e=>setDevice(e.target.value)} required maxLength={100} autoComplete="off"/><p>この端末を見分ける名前です</p></div><div className="auth-bottom"><button className="auth-primary" onClick={register} disabled={busy||!device.trim()}><BiometricIcon/>{busy?'作成しています…':'この端末のパスキーを作成'}</button></div></AuthFrame>;
}
