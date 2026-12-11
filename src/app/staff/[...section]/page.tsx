import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {StaffConsole} from '@/components/staff-console';
import {origin} from '@/lib/core';
export const metadata:Metadata={title:'MOGCIAの管理画面',robots:{index:false,follow:false}};
export default async function Page({params}:{params:Promise<{section:string[]}>}){const {section}=await params;if(!['contracts','products','audit','account','staff','integrations'].includes(section[0])||section.length>2)notFound();return <StaffConsole loginURL={`${origin}/login?intent=staff`}/>;}
