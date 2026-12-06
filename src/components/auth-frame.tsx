'use client';
import {useEffect,useState} from 'react';
import {Brand} from './brand';
import {AuthSupport} from './auth-support';
export function AuthFrame({children,centered=false}:{children:React.ReactNode;centered?:boolean}){
 const [domain,setDomain]=useState('');
 useEffect(()=>{setDomain(window.location.host);},[]);
 return <div className="auth-screen"><div className="auth-sheet"><header className="auth-header"><Brand small/><span className="auth-domain">{domain}</span></header><main className={`auth-main ${centered?'auth-main-centered':''}`}>{children}</main><AuthSupport/></div></div>;
}
export function AuthSymbol({success=false,danger=false}:{success?:boolean;danger?:boolean}){
 return <svg className={`auth-symbol ${danger?'auth-symbol-danger':''}`} width="48" height="48" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true"><circle cx="24" cy="24" r="20"/>{success?<path d="m14 24 7 7 14-15"/>:<><path d="M24 12v15" strokeLinecap="round"/><circle cx="24" cy="34" r="1.5" fill="currentColor" stroke="none"/></>}</svg>;
}
export function BiometricIcon(){return <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M3 8V4h4m10 0h4v4M3 16v4h4m10 0h4v-4M8 9v2m8-2v2m-5-3v6h2m-5 2c2 2 6 2 8 0"/></svg>;}
