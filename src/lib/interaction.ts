import { createHmac,timingSafeEqual } from 'node:crypto';
const key=()=>process.env.OIDC_COOKIE_KEYS?.split(',')[0];
export function signInteraction(uid:string) {
 const k=key();if(!k)throw new Error('OIDC_COOKIE_KEYS is required');
 const value=`${uid}.${Math.floor(Date.now()/1000)+600}`;
 return `${value}.${createHmac('sha256',k).update(value).digest('base64url')}`;
}
export function readInteraction(value:string|undefined) {
 const k=key();if(!value || !k)return null;
 const [uid,expiry,signature,...extra]=value.split('.');
 if(!uid || !expiry || !signature || extra.length || Number(expiry)<Date.now()/1000)return null;
 const expected=createHmac('sha256',k).update(`${uid}.${expiry}`).digest('base64url');
 if(signature.length!==expected.length || !timingSafeEqual(Buffer.from(signature),Buffer.from(expected)))return null;
 return uid;
}
