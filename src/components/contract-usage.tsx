'use client';
import {useEffect,useState} from 'react';
import {api,date,errorMessage} from '@/lib/client';
export function ContractUsage({productId,organizationId,limits}:{productId:string;organizationId:string;limits:{key:string;label:string;limit:number|null}[]}){
 const [data,setData]=useState<any>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function load(){setBusy(true);setError('');try{const next=await api(`staff/products/${encodeURIComponent(productId)}/usage?organizationId=${organizationId}`);setData(next);if(next.error)setError(next.error);}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
 useEffect(()=>{void load();},[productId,organizationId]);
 return <div>{limits.map(e=>{const value=data?.values?.[e.key],ratio=typeof value==='number'&&e.limit!==null?(e.limit===0?(value>0?100:0):value/e.limit*100):null;return <div className="staff-usage" key={e.key}><strong>{e.label} {value??'未取得'} / {e.limit??'上限なし'}</strong>{ratio!==null?<div className="contract-meter" role="progressbar" aria-label={e.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100,ratio)}><span style={{width:`${Math.min(100,ratio)}%`,background:ratio>=100?'#b42318':ratio>=80?'#b77900':'#2457d6'}}/></div>:null}</div>;})}<p>取得：{date(data?.asOf||null)}</p>{error?<p role="alert">{error}</p>:null}<button className="text-button" disabled={busy} onClick={()=>void load()}>{busy?'使用数を取得中…':'使用数を更新'}</button></div>;
}
