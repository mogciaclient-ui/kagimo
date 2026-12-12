import type {Metadata} from 'next';
import {cookies} from 'next/headers';
import {readInteraction} from '@/lib/interaction';
import {query} from '@/lib/db';
import {Login} from '@/components/login';
export const metadata:Metadata={title:'ログイン'};
export default async function Page({searchParams}:{searchParams:Promise<{intent?:string;reauth?:string;product?:string;pc?:string}>}){const params=await searchParams;let service: {name:string;returnDomain:string}|undefined;
 if(params.pc==='1'){const uid=readInteraction((await cookies()).get('kg_interaction')?.value);if(uid){const row=(await query("SELECT p.name,i.payload->'params'->>'redirect_uri' AS redirect FROM oidc_store i JOIN products p ON p.client_id=i.payload->'params'->>'client_id' WHERE i.model='Interaction' AND i.id=$1 AND i.expires_at>now()",[uid])).rows[0];if(row?.redirect)service={name:row.name,returnDomain:new URL(row.redirect).host};}}
 return <Login service={service} initialMethod={params.pc==='1'?'pc':undefined} expectedProduct={params.product==='milqa'?'milqa':undefined} forceReauth={params.reauth==='1'} intent={params.intent==='staff'?'staff':params.intent==='account'?'account':'service'}/>;}
