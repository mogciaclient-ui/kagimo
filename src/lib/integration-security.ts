import {createCipheriv,createDecipheriv,randomBytes,timingSafeEqual} from 'node:crypto';
import {assert,hash} from './core';
export function integrationURL(value:unknown){
 assert(typeof value==='string'&&value.length<=2048,'接続先URLを確認してください');
 let url:URL;try{url=new URL(value);}catch{throw Error('接続先URLを確認してください');}
 assert(url.protocol==='https:'&&!url.username&&!url.password&&!url.hash,'接続先は認証情報を含まないHTTPS URLを指定してください');return url;
}
// Remote probes are restricted to deployment-controlled hosts, never arbitrary staff input.
export function outboundURL(value:unknown,env:NodeJS.ProcessEnv=process.env){
 const url=integrationURL(value),allowed=(env.INTEGRATION_ALLOWED_HOSTS||'').split(',').map(s=>s.trim()).filter(Boolean);
 assert(allowed.includes(url.host),'接続先をINTEGRATION_ALLOWED_HOSTSに登録してください',503);return url;
}
function encryptionKey(){const key=Buffer.from(process.env.INTEGRATION_ENCRYPTION_KEY||'','base64');assert(key.length===32,'連携キーの暗号化設定が必要です',503);return key;}
export function encryptAPIKey(value:string){assert(value.length>0&&value.length<=4096,'APIキーを確認してください');const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryptionKey(),iv);const data=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64');}
export function decryptAPIKey(value:string){const data=Buffer.from(value,'base64'),cipher=createDecipheriv('aes-256-gcm',encryptionKey(),data.subarray(0,12));cipher.setAuthTag(data.subarray(12,28));return Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]).toString('utf8');}
export function verifyClientSecret(actual:string,expected:string){const value=hash(actual);return /^[a-f0-9]{64}$/.test(expected)&&timingSafeEqual(Buffer.from(value),Buffer.from(expected));}
