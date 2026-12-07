'use client';
import {updateSocialLimit} from '@/lib/social-account-limits';
type Definition={product_id:string;key:string;label:string;unit:string};
export function LimitFields({product,definitions,limits,onChange}:{product:string;definitions:Definition[];limits:Record<string,number|null>;onChange:(v:Record<string,number|null>)=>void}){
 const perSNS=product==='signal'&&definitions.some(d=>d.key==='instagram_accounts');
 return <>{definitions.filter(d=>d.product_id===product&&(!perSNS||d.key!=='sns_accounts')).map(d=><div key={d.key}><label>{d.label}（{d.unit}）<input type="number" min={0} step={1} disabled={limits[d.key]===null} value={limits[d.key]??''} onChange={e=>onChange(updateSocialLimit(limits,d.key,Number(e.target.value)))}/></label><label className="staff-checkbox"><input type="checkbox" checked={limits[d.key]===null} onChange={e=>onChange(updateSocialLimit(limits,d.key,e.target.checked?null:0))}/>上限なし</label></div>)}{perSNS&&<p className="tiny">0個のSNSは追加できません。{limits.sns_accounts===null?'合計の上限は設けず、SNSごとの枠で管理します。':`合計 ${limits.sns_accounts} アカウント。`}{['instagram_accounts','facebook_accounts','tiktok_accounts'].every(k=>limits[k]===null)&&limits.sns_accounts!==null?'現在は従来の合計上限です。SNS別の数を入力すると切り替わります。':''}</p>}</>;
}
