import type {Metadata} from 'next';
import {Login} from '@/components/login';
export const metadata:Metadata={title:'ログイン'};
export default async function Page({searchParams}:{searchParams:Promise<{intent?:string;reauth?:string}>}){const params=await searchParams;return <Login forceReauth={params.reauth==='1'} intent={params.intent==='staff'?'staff':params.intent==='account'?'account':'service'}/>;}
