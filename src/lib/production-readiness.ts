import {upmoClient} from './upmo-identity';
import {milqaClient} from './milqa-identity';
import {createPrivateKey} from 'node:crypto';
export type ReadinessCheck={name:string;ok:boolean;requirement:string};
export function productionReadiness(env:NodeJS.ProcessEnv):ReadinessCheck[]{
 const checks:ReadinessCheck[]=[];
 const add=(name:string,ok:boolean,requirement:string)=>checks.push({name,ok,requirement});
 const configured=(value:string|undefined)=>Boolean(value?.trim())&&!/^(?:<|replace|change|example|todo)/i.test(value!.trim());
 add('APP_ORIGIN',['https://kagimo.app','https://www.kagimo.app'].includes(env.APP_ORIGIN||''),'公開するkagimo.appまたはwww.kagimo.appのHTTPS originと一致');
 add('ADMIN_ORIGIN',env.ADMIN_ORIGIN==='https://admin.kagimo.app','https://admin.kagimo.app に固定');
 add('RP_ID',env.RP_ID==='kagimo.app','kagimo.app に固定');
 add('LOCAL_DATABASE',!env.LOCAL_DATABASE,'本番では組み込みDBを無効化');
 let database=false;
 try{const u=new URL(env.DATABASE_URL||'');database=['postgres:','postgresql:'].includes(u.protocol)&&Boolean(u.username)&&configured(decodeURIComponent(u.password))&&u.pathname.length>1&&(Boolean(u.searchParams.get('host')?.startsWith('/cloudsql/'))||(Boolean(u.hostname)&&!['localhost','127.0.0.1','::1','[::1]'].includes(u.hostname)));}catch{}
 add('DATABASE_URL',database,'専用PostgreSQLの接続情報（Cloud SQL socketの場合はhostクエリを指定）');
 add('RESEND_API_KEY',configured(env.RESEND_API_KEY)&&env.RESEND_API_KEY!.startsWith('re_'),'Resendの本番APIキーをSecret Managerから設定');
 add('MAIL_FROM',Boolean(env.MAIL_FROM&&/^(?:[^<>]+<)?[^\s<>@]+@kagimo\.app>?$/.test(env.MAIL_FROM.trim())),'認証済みkagimo.appドメインの送信元');
 add('SIGNAL_CLIENT_ID',env.SIGNAL_CLIENT_ID==='signal','Signal側と一致する signal');
 add('SIGNAL_REDIRECT_URI',env.SIGNAL_REDIRECT_URI==='https://signal-tool.com/api/kagimo/callback','Signalの登録済み本番コールバックと完全一致');
 const cookieKeys=(env.OIDC_COOKIE_KEYS||'').split(',');
 add('OIDC_COOKIE_KEYS',cookieKeys.every(key=>configured(key)&&key.length>=43)&&new Set(cookieKeys).size===cookieKeys.length,'32バイト以上の乱数から作った署名キー（複数指定時は重複なし）');
 let jwks=false;
 try{
  const keys=JSON.parse(env.OIDC_JWKS||'').keys;
  jwks=Array.isArray(keys)&&keys.length>0&&keys.every(key=>{
   if(key.kty!=='RSA'||key.alg!=='RS256'||key.use!=='sig'||!key.kid||!key.d)return false;
   const privateKey=createPrivateKey({key,format:'jwk'});
   return privateKey.asymmetricKeyType==='rsa'&&(privateKey.asymmetricKeyDetails?.modulusLength||0)>=2048;
  })&&new Set(keys.map(key=>key.kid)).size===keys.length;
 }catch{}
 add('OIDC_JWKS',jwks,'2048ビット以上のRS256署名秘密鍵・固有kidを持つJWKS');
 if(env.WEBHOOK_SECRET_SIGNAL)add('WEBHOOK_SECRET_SIGNAL',configured(env.WEBHOOK_SECRET_SIGNAL)&&env.WEBHOOK_SECRET_SIGNAL.length>=43,'Signal受信側と一致する32バイト以上のランダムなWebhook署名鍵');
 if(env.MILQA_OIDC_ENABLED==='1'){let valid=false;try{valid=Boolean(milqaClient(env));}catch{}add('MILQA_REDIRECT_URI',valid,'milqa専用クライアントと完全一致するHTTPS callback（Signalとは別）');}
 if(env.UPMO_OIDC_ENABLED==='1'){let valid=false;try{valid=Boolean(upmoClient(env));}catch{}add('UPMO_REDIRECT_URI',valid,'upmo専用クライアントの完全一致HTTPS callback（Signal/milqaとは別）');}
 return checks;
}
