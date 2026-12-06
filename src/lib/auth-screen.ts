import {ApiError,errorMessage} from './client';
export type AuthFailureKind='qr-expired'|'qr-used'|'invite-expired'|'enrollment-expired'|'register-failed'|'login-denied'|'invalid';
export type AuthFailure={kind:AuthFailureKind;message?:string;organization?:string};
export function authFailure(error:unknown,registration=false):AuthFailure{
 if(error instanceof ApiError){
  const kinds:Record<string,AuthFailureKind>={QR_EXPIRED:'qr-expired',QR_USED:'qr-used',INVITATION_EXPIRED:'invite-expired',ENROLLMENT_QR_EXPIRED:'enrollment-expired',LOGIN_DENIED:'login-denied'};
  if(error.code&&kinds[error.code])return {kind:kinds[error.code],message:error.message,organization:error.details?.organization};
  if(error.code==='INVITATION_INVALID'||error.code==='INVITATION_REVOKED'||error.status===404)return {kind:'invalid',message:error.message,organization:error.details?.organization};
 }
 return {kind:registration?'register-failed':'invalid',message:errorMessage(error)};
}
export function automaticDeviceName(){
 if(typeof navigator==='undefined')return '';
 const ua=navigator.userAgent;
 const os=/iPhone/.test(ua)?'iPhone':/iPad/.test(ua)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1?'iPad':/Android/.test(ua)?'Android':/Windows/.test(ua)?'Windows':/Mac/.test(ua)?'Mac':'端末';
 const browser=/Edg\//.test(ua)?'Edge':/Chrome/.test(ua)?'Chrome':/Safari/.test(ua)?'Safari':/Firefox/.test(ua)?'Firefox':'ブラウザ';
 return `${os}・${browser}`;
}
export function timeRemaining(expiresAt:string){return Math.max(0,Math.ceil((new Date(expiresAt).getTime()-Date.now())/1000));}
export function minuteClock(seconds:number){return `${Math.floor(seconds/60)}:${(seconds%60).toString().padStart(2,'0')}`;}
