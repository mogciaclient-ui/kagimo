import {query} from './db';
export async function contractAllowed(userId:string,product:string,organization?:string){
 const result=await query(`SELECT 1 FROM memberships m JOIN organizations o ON o.id=m.organization_id JOIN product_roles r ON r.membership_id=m.id
 WHERE m.user_id=$1 AND r.product=$2 AND ($3::uuid IS NULL OR m.organization_id=$3) AND m.status='active' AND o.status='active' AND (
 (NOT (o.contracts_managed AND $2='signal') AND NOT EXISTS(SELECT 1 FROM organization_contract_integrations WHERE organization_id=o.id AND product_id=$2) AND NOT EXISTS(SELECT 1 FROM contract_integrations WHERE product_id=$2 AND enabled)) OR EXISTS(
 SELECT 1 FROM subscriptions s WHERE s.organization_id=o.id AND s.product_id=$2 AND s.status IN ('active','trial') AND s.starts_on<=(now() AT TIME ZONE 'Asia/Tokyo')::date AND (s.ends_on IS NULL OR s.ends_on>=(now() AT TIME ZONE 'Asia/Tokyo')::date))) LIMIT 1`,[userId,product,organization||null]);
 return Boolean(result.rowCount);
}
export function validateLimits(input:unknown,keys:string[]):Record<string,number|null>{
 if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('上限を確認してください');
 const entries=Object.entries(input);if(entries.length!==keys.length||entries.some(([key,value])=>!keys.includes(key)||value!==null&&(!Number.isSafeInteger(value)||Number(value)<0)))throw new Error('登録済みの項目ごとに0以上の整数または上限なしを指定してください');
 const result=Object.fromEntries(entries);const sns=['instagram_accounts','facebook_accounts','tiktok_accounts'];
 if(keys.includes('sns_accounts')&&sns.every(k=>keys.includes(k))&&sns.some(k=>result[k]!==null))result.sns_accounts=sns.every(k=>result[k]!==null)?sns.reduce((n,k)=>n+Number(result[k]),0):null;
 if(result.sns_accounts!==null&&result.sns_accounts!==undefined&&!Number.isSafeInteger(result.sns_accounts))throw new Error("接続数の合計を確認してください");
 return result;
}
