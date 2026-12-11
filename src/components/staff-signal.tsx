'use client';
import {useEffect,useState} from 'react';
import {api,date} from '@/lib/client';
import type {SignalReadResult,SignalReadStatus} from '@/lib/signal-management-types';
const messages:Record<SignalReadStatus,string>={ready:'',disabled:'Signalとの接続は準備中です',unavailable:'Signalの情報を取得できません 時間をおいて確認してください',forbidden:'Signal側の管理者権限・本人ID・会社の対応付けを確認してください',authentication_failed:'Signalとの認証設定を確認してください',not_ready:'Signalの管理APIまたは会社の対応付けがまだ準備できていません',invalid_response:'Signalの応答を確認できませんでした'};
const posts:Record<string,string>={draft:'下書き',pending_approval:'承認待ち',rejected:'修正待ち',scheduled:'予約',publishing:'公開処理中',published:'公開済み',failed:'公開失敗'};
const accountStatus:Record<string,string>={connected:'接続中',disconnected:'切断',expired:'期限切れ',error:'接続エラー',pending:'確認待ち'};
const checkStatus:Record<string,string>={connected:'正常',ok:'正常',verified:'確認済み',attention:'確認が必要',unavailable:'確認できません',success:'正常',healthy:'正常',failed:'失敗',error:'エラー',expired:'期限切れ',unknown:'未確認',degraded:'一部に問題あり'};
const usd=(v:number)=>new Intl.NumberFormat('ja-JP',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:4}).format(v);
const when=(v:string|null)=>v?date(v):'未取得';
export function useSignalManagement(ids:string[],detail=false){
 const key=`${detail?'detail':'list'}:${[...ids].sort().join(',')}`;
 const [state,setState]=useState<{key:string;result:SignalReadResult|null}>({key:'',result:null});
 const [revision,setRevision]=useState(0);
 useEffect(()=>{
  if(!ids.length)return;
  let active=true,timedOut=false;setState({key,result:null});
  const timer=setTimeout(()=>{timedOut=true;if(active)setState({key,result:{status:'unavailable',items:[],asOf:null,requestIds:[]}});},30000);
  const path=detail?`staff/signal/organizations/${encodeURIComponent(ids[0])}`:'staff/signal/organizations';
  void api<SignalReadResult>(path,detail?undefined:{organizationIds:ids}).then(result=>{if(active&&!timedOut)setState({key,result});})
   .catch(()=>{if(active)setState({key,result:{status:'unavailable',items:[],asOf:null,requestIds:[]}});}).finally(()=>clearTimeout(timer));
  return()=>{active=false;clearTimeout(timer);};
  // The stable key includes every organization ID and the detail/list mode.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[key,revision]);
 return {result:state.key===key?state.result:null,reload:()=>setRevision(r=>r+1)};
}
export function SignalListCell({result,organizationId}:{result:SignalReadResult|null;organizationId:string}){
 if(!result)return <span className="tiny">取得中…</span>;
 if(result.status!=='ready')return <span className="tiny">{result.status==='disabled'?'接続準備中':'取得できません'}</span>;
 const item=result.items.find(o=>o.organizationId===organizationId);
 if(!item)return <span className="tiny">未連携</span>;
 return <div className="signal-list-summary"><strong>{item.workspaceCount}ワークスペース · SNS {item.usage.snsAccounts}件</strong><span>AI {item.usage.aiRequests}回 · {usd(item.usage.aiSpentOrReservedUsd)}（概算・予約額含む）</span><span>{item.usage.month} · {item.workspaces.some(w=>w.posts.byStatus.failed||w.snsAccounts.some(a=>['disconnected','error','expired'].includes(a.status)))?'確認が必要な項目あり':'取得済み'}</span></div>;
}
export function SignalListNotice({result}:{result:SignalReadResult|null}){
 if(!result||result.status==='ready')return null;
 return <p className="tiny" role="status">{messages[result.status]}{result.requestIds.length?` · 問い合わせ番号：${result.requestIds.join(' / ')}`:''}</p>;
}
export function StaffSignalDetails({organizationId}:{organizationId:string}){
 const {result,reload}=useSignalManagement([organizationId],true);
 const item=result?.items.find(o=>o.organizationId===organizationId);
 return <section className="panel signal-detail" aria-labelledby="signal-detail-title"><div className="panel-heading"><div><h2 id="signal-detail-title">Signal. の状況</h2><p>接続・投稿の状態と、使用数を確認できます</p></div><button className="secondary" onClick={reload} disabled={!result}>再取得</button></div>
 {!result?<p role="status">Signalの情報を取得しています…</p>:result.status!=='ready'?<p role="status">{messages[result.status]}</p>:!item?<p>この会社はSignalにまだ対応付けられていません</p>:<>
 <p className="tiny">取得：{when(result.asOf)} · AIは当月（{item.usage.month}）・投稿件数は全期間</p>
 <dl className="signal-totals"><div><dt>ワークスペース</dt><dd>{item.workspaceCount}</dd></div><div><dt>SNS接続数</dt><dd>{item.usage.snsAccounts}件</dd></div><div><dt>AI利用回数</dt><dd>{item.usage.aiRequests}回</dd></div><div><dt>AI概算原価・予約額</dt><dd>{usd(item.usage.aiSpentOrReservedUsd)}</dd></div></dl>
 <p className="tiny">AIの金額は確定した原価と処理中の予約額の合計で、請求額ではありません 契約・会社単位の上限はkagimoの契約欄で確認してください</p>
 {item.workspaces.map(w=><article className="signal-workspace" key={w.id}><h3>{w.name}</h3><dl className="signal-facts"><div><dt>担当する運用代行</dt><dd>{w.operators.length?w.operators.map(o=>o.name).join('・'):'未割り当て'}</dd></div><div><dt>公開前の承認</dt><dd>{w.approvalRequired?'必要':'不要'}</dd></div><div><dt>次回の予約</dt><dd>{w.posts.nextScheduledAt?when(w.posts.nextScheduledAt):'予約なし'}</dd></div></dl>
 <h4>投稿の状況</h4><div className="signal-post-counts"><span>合計 {w.posts.total}件</span>{Object.entries(posts).map(([key,label])=><span key={key} className={key==='failed'&&w.posts.byStatus[key]?'staff-warning':''}>{label} {w.posts.byStatus[key]}件</span>)}</div>
 <h4>SNSの接続</h4>{w.snsAccounts.length?<div className="table-wrap"><table><thead><tr><th>SNS・アカウント</th><th>接続状態</th><th>接続確認</th><th>最終同期</th></tr></thead><tbody>{w.snsAccounts.map((a,i)=><tr key={`${a.platform}:${a.username}:${i}`}><td>{a.platform}<br/><strong>{a.username}</strong></td><td>{accountStatus[a.status]||a.status}</td><td>{a.connectionCheck?<>{checkStatus[a.connectionCheck.status]||a.connectionCheck.status}<small>確認：{when(a.connectionCheck.checkedAt)}</small><small>投稿：{a.connectionCheck.canPost===null?'未確認':a.connectionCheck.canPost?'可':'不可'} · 分析：{a.connectionCheck.canFetchAnalytics===null?'未確認':a.connectionCheck.canFetchAnalytics?'可':'不可'}</small></>:'未確認'}</td><td>{when(a.lastSyncedAt)}</td></tr>)}</tbody></table></div>:<p>接続SNSはありません</p>}
 <h4>ワークスペースの使用数</h4><p>SNS {w.usage.snsAccounts.used}件 · AI {w.usage.ai.requests}回 / {w.usage.ai.workspaceRequestLimit??'未設定'} · 概算原価・予約額 {usd(w.usage.ai.spentOrReservedUsd)} / 予算 {w.usage.ai.workspaceBudgetUsd===null?'未設定':usd(w.usage.ai.workspaceBudgetUsd)}</p>
 </article>)}
 </>}
 {result?.requestIds.length?<p className="tiny">問い合わせ番号：{result.requestIds.join(' / ')}</p>:null}
 </section>;
}
