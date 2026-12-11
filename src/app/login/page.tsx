import type {Metadata} from 'next';
import {Login} from '@/components/login';
export const metadata:Metadata={title:'ログイン'};
export default async function Page({searchParams}:{searchParams:Promise<{intent?:string;reauth?:string;product?:string}>}){const params=await searchParams;return <Login expectedProduct={params.product==='upmo'?'upmo':params.product==='milqa'?'milqa':undefined} forceReauth={params.reauth==='1'} intent={params.intent==='staff'?'staff':params.intent==='account'?'account':'service'}/>;}
