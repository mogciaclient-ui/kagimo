'use client';
import {useState} from 'react';
import {AuthFrame} from './auth-frame';
import {api,errorMessage} from '@/lib/client';
export function SignalCompanyChoice({organizations}:{organizations:{id:string;name:string}[]}){
 const [selected,setSelected]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function submit(){if(!selected||busy)return;setBusy(true);setError('');try{const result=await api<{redirect:string}>('login/company',{organizationId:selected});window.location.assign(result.redirect);}catch(e){setError(errorMessage(e));setBusy(false);}}
 return <AuthFrame><h1>どの会社のSignalを開きますか？</h1><p>本人確認は完了しました。今回ログインする会社を選んでください。</p><fieldset disabled={busy}><legend>ログイン先の会社</legend>{organizations.map(o=><label key={o.id} style={{display:'block',padding:16}}><input type="radio" name="company" value={o.id} checked={selected===o.id} onChange={()=>setSelected(o.id)}/>{o.name}</label>)}</fieldset><p role="status">{selected?`${organizations.find(o=>o.id===selected)?.name} のSignalを開きます`:'会社はまだ選択されていません'}</p><button className="auth-primary" disabled={!selected||busy} onClick={()=>void submit()}>{busy?'ログインしています…':'この会社のSignalを開く'}</button>{error?<p role="alert">{error}</p>:null}</AuthFrame>;
}
