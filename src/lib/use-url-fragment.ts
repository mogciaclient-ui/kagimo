'use client';
import {useEffect,useState} from 'react';
export function useUrlFragment(){
 const [fragment,setFragment]=useState<string|null>(null);
 useEffect(()=>{
  const update=()=>setFragment(window.location.hash.slice(1));update();
  window.addEventListener('hashchange',update);
  return()=>window.removeEventListener('hashchange',update);
 },[]);
 return fragment;
}
