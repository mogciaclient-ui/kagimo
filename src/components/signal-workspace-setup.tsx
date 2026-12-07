'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {api,errorMessage} from '@/lib/client';
import {CustomerAccounts} from './customer-accounts';
import type {WorkspaceList,WorkspaceResult} from '@/lib/signal-workspaces';
type Data=WorkspaceList&{enabled:boolean;operatorAccessEnabled?:boolean};
export function CompanySignalAccounts({organizationId,organizationName,loginURL}:{organizationId:string;organizationName:string;loginURL:string}){
 const [data,setData]=useState<Data|null>(null),[search,setSearch]=useState(''),[mode,setMode]=useState('existing'),[selected,setSelected]=useState(''),[name,setName]=useState(organizationName);
 const [busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[confirmed,setConfirmed]=useState(false);
 const generation=useRef(0);
 const load=useCallback(async(search:string,after?:string)=>{
  const request=++generation.current;setLoading(true);
  try{const result=await api<Data>(`staff/signal-workspaces?${new URLSearchParams({organizationId,search,...(after?{after}:{})})}`);if(request!==generation.current)return;
   setData(old=>after&&old?{...result,items:[...old.items,...result.items.filter(w=>!old.items.some(existing=>existing.id===w.id))]}:result);
   setSelected('');setConfirmed(false);setError('');
  }finally{if(request===generation.current)setLoading(false);}
 },[organizationId]);
 useEffect(()=>{void load('').catch(e=>setError(errorMessage(e)));return()=>{generation.current++;};},[load]);
 const connected=Boolean(data?.enabled&&data.current);
 const customerReady=!loading&&!error&&(connected||data?.enabled===false);
 const chosen=data?.items.find(w=>w.id===selected);
 async function connect(){
  if(busy)return;setBusy(true);setError('');setNotice('');generation.current++;
  try{
   const result=await api<WorkspaceResult>('staff/signal-workspaces',{organizationId,action:mode==='new'?'create':'link',...(mode==='new'?{name}:{workspaceId:selected}),reason:mode==='new'?'会社のSignal作業場所を作成して接続':'確認済みのSignal作業場所を会社へ接続',confirmed});
   setData({enabled:true,operatorAccessEnabled:data?.operatorAccessEnabled,organizationId,current:result.workspace,items:[],nextCursor:null});setConfirmed(false);setNotice('Signal.の作業場所を接続しました。下の画面からお客さまを招待できます。');
  }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
 }
 return <><section className="panel staff-form"><h2>Signal.の作業場所を接続</h2><p>{organizationName}のお客さまが使うSignal.の作業場所を設定します。</p>
 {loading?<p role="status">接続状況と作業場所を確認しています…</p>:null}
 {data?.enabled===false?<p role="status">接続設定は準備中です。Signal.側の作業場所APIとの接続完了後に利用できます。</p>:null}
 {connected?<><p role="status">接続済み：<strong>{data!.current!.name}</strong></p><p className="tiny">作業場所ID：{data!.current!.id}</p>{data?.operatorAccessEnabled?<a className="primary" href="https://signal-tool.com/api/kagimo/start" target="_blank" rel="noreferrer">運営アカウントでSignal.を開く</a>:<p>運営アカウントで各社を開く機能は接続準備中です。クライアントの招待とは別に利用できます。</p>}<p>Signal.を開いた後、左上で会社の作業場所を選択してください。有効な契約のある会社を、クライアント未招待でも運営できます。</p><p>接続先の変更や、別会社の作業場所への付け替えはこの画面では行いません。</p></>:null}
 {data?.enabled&&!connected?<><p>まだ接続されていません。既存の作業場所を選ぶか、新しく作成してください。</p><label>接続方法<select value={mode} disabled={busy} onChange={e=>{setMode(e.target.value);setConfirmed(false);}}><option value="existing">既存の作業場所を選ぶ</option><option value="new">新しく作成する</option></select></label>
 {mode==='existing'?<><form onSubmit={e=>{e.preventDefault();setNotice('');void load(search).catch(e=>setError(errorMessage(e)));}}><label>作業場所を名前で検索<input value={search} maxLength={200} onChange={e=>setSearch(e.target.value)}/></label><button className="secondary" disabled={busy||loading}>検索</button></form><label htmlFor={`signal-workspace-${organizationId}`}>Signal.の作業場所</label><select id={`signal-workspace-${organizationId}`} value={selected} disabled={busy||loading} onChange={e=>{setSelected(e.target.value);setConfirmed(false);}}><option value="">作業場所を選択</option>{data.items.map(w=><option key={w.id} value={w.id}>{w.name}（{w.id}）</option>)}</select>{!loading&&!data.items.length?<p>選択できる作業場所がありません。検索条件を変えるか、新しく作成してください。</p>:null}{data.nextCursor?<button className="secondary" disabled={busy||loading} onClick={()=>void load(search,data.nextCursor!).catch(e=>setError(errorMessage(e)))}>さらに表示</button>:null}</>:<label>新しい作業場所の名前<input value={name} maxLength={200} disabled={busy} onChange={e=>{setName(e.target.value);setConfirmed(false);}}/></label>}
 <p>接続する会社：<strong>{organizationName}</strong><br/>作業場所：<strong>{mode==='new'?name:chosen?.name||'未選択'}</strong>{mode==='existing'&&chosen?<>（{chosen.id}）</>:null}</p><label className="staff-checkbox"><input type="checkbox" checked={confirmed} disabled={busy||loading} onChange={e=>setConfirmed(e.target.checked)}/>この会社のお客さまが使う作業場所であることを確認しました</label><button className="primary" disabled={busy||loading||!confirmed||(mode==='new'?!name.trim():!chosen)} onClick={()=>void connect()}>{busy?'接続しています…':mode==='new'?'作業場所を作成して接続':'選んだ作業場所を接続'}</button></>:null}
 <button className="text-button" disabled={busy||loading} onClick={()=>void load(search).catch(e=>setError(errorMessage(e)))}>接続状況を再読み込み</button>
 {error?<p className="error" role="alert">{error} <a href={`${loginURL}&reauth=1`}>本人確認へ</a></p>:null}{notice?<p role="status">{notice}</p>:null}</section>
 <CustomerAccounts organizationId={organizationId} organizationName={organizationName} loginURL={loginURL} workspaceReady={customerReady} workspaceMessage={data?.enabled?'先に上の画面でSignal.の作業場所を接続してください。':'作業場所の接続状況を確認しています。'}/></>;
}
