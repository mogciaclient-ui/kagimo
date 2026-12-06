import type {Metadata} from 'next';
import {Login} from '@/components/login';
export const metadata:Metadata={title:'ログイン'};
export default async function Page({searchParams}:{searchParams:Promise<{intent?:string}>}){const params=await searchParams;return <Login intent={params.intent==='staff'?'staff':params.intent==='account'?'account':'service'}/>;}
