'use client';
import {useCallback,useEffect,useState} from 'react';
import {api,errorMessage} from '@/lib/client';
type Customer={id:string;name:string;email:string;status:string;role:string;registered:boolean;enabled:boolean;sync_status:string;revision:number;linked?:boolean;invitation:{used_at:string|null;delivery_failed:boolean;revoked_at:string|null}|null};
const roleNames:Record<string,string>={viewer:'閲覧者',editor:'編集者',approver:'承認者',owner:'会社の管理者'};
export function CustomerAccounts({organizationId,organizationName,loginURL,workspaceReady=true,workspaceMessage}:{organizationId:string;organizationName:string;loginURL:string;workspaceReady?:boolean;workspaceMessage?:string}){
 const [data,setData]=useState<{enabled:boolean;customers:Customer[]}|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const load=useCallback(async()=>setData(await api(`staff/customers?${new URLSearchParams({organizationId})}`)),[organizationId]);
 useEffect(()=>{let active=true;void api<{enabled:boolean;customers:Customer[]}>(`staff/customers?${new URLSearchParams({organizationId})}`).then(d=>{if(active)setData(d);}).catch(e=>{if(active)setError(errorMessage(e));});return()=>{active=false;};},[organizationId]);
 async function run(fn:()=>Promise<void>){if(busy)return;setBusy(true);setError('');setNotice('');try{await fn();}catch(e){setError(errorMessage(e));}finally{try{await load();}catch(e){setError(errorMessage(e));}setBusy(false);}}
 async function provision(name:string,email:string,role:string){
  const result=await api<{signalReady:boolean;registered?:boolean}>('staff/customers/invite',{organizationId,name,email,role});
  setNotice(result.signalReady?(result.registered?'登録済みのパスキーを引き継いでSignal.を発行しました。招待の再送や再登録は不要です。':'Signal.アカウントを発行し、招待メールを送信しました'):'利用者を保存しましたがSignal.の発行が完了していません。一覧から発行を再試行してください。招待メールはまだ送っていません。');
  return result.signalReady;
 }
 return <section className="panel staff-form"><h2>お客さまのSignal.アカウント</h2><p>{organizationName}のクライアントは、必要になった時点で招待できます。運営側で利用を始めるための招待は不要です。</p>
 {!data&&!error?<p role="status">アカウントを確認しています…</p>:null}
 {data&&!data.enabled?<p role="status">アカウント発行は接続準備中です。Signal.側の顧客向けAPIの接続完了後に利用できます。</p>:null}
 <form onSubmit={e=>{e.preventDefault();const form=e.currentTarget,f=new FormData(form);void run(async()=>{if(await provision(String(f.get('name')),String(f.get('email')),String(f.get('role'))))form.reset();});}}>
 {!workspaceReady?<p role="status">{workspaceMessage}</p>:null}<h3>利用者を招待</h3><label>名前<input name="name" required maxLength={100}/></label><label>メールアドレス<input name="email" type="email" required maxLength={254}/></label><label>この会社のSignal.での権限<select name="role" defaultValue="viewer">{Object.entries(roleNames).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><p className="tiny">MOGCIAの社員管理画面や、ほかの会社への管理権限は付与しません。</p><button className="primary" disabled={busy||!data?.enabled||!workspaceReady}>{busy?'処理しています…':'アカウントを発行して招待'}</button></form>
 {data?.customers.map(c=><section key={c.id}><h3>{c.name}</h3><p>{c.email} · {roleNames[c.role]||c.role}</p><p>Signal.：{c.sync_status==='ready'?(c.enabled?'発行済み':'利用停止中'):!c.sync_status||c.sync_status==='pending'&&!c.enabled?'未発行':'発行・設定の再試行が必要'} / {c.registered?'パスキー登録済み':c.invitation?.delivery_failed?'招待メール送信失敗':c.invitation&&!c.invitation.revoked_at?'パスキー登録待ち':'招待未送信'}</p>
 {c.status==='active'?<>{!c.linked&&c.sync_status!=='ready'?<button className="primary" disabled={busy||!data.enabled||!workspaceReady} onClick={()=>void run(async()=>{await provision(c.name,c.email,c.role);})}>Signal.を発行して招待</button>:null}{c.linked?<form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void run(async()=>{await api('staff/customers/signal',{organizationId,userId:c.id,revision:c.revision,enabled:f.get('enabled')==='on',reason:f.get('reason')});setNotice('Signal.の設定を保存しました。招待未送信の場合は「招待メールを送信・再送」を押してください。');});}}><label><input name="enabled" type="checkbox" defaultChecked={c.enabled} key={`${c.id}-${c.revision}`}/>Signal.の利用を許可する</label><label>設定・再試行の理由<input name="reason" required maxLength={500}/></label><button className="secondary" disabled={busy||!data.enabled}>保存・発行を再試行</button></form>:null}{!c.registered&&c.enabled&&c.sync_status==='ready'?<button className="secondary" disabled={busy||!data.enabled} onClick={()=>void run(async()=>{await api('staff/customers/reinvite',{organizationId,userId:c.id});setNotice('招待メールを送信しました');})}>招待メールを送信・再送</button>:null}</>:null}</section>)}
 {error?<p className="error" role="alert">{error} <a href={`${loginURL}&reauth=1`}>本人確認へ</a></p>:null}{notice?<p role="status">{notice}</p>:null}</section>;
}
