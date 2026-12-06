import type {Metadata} from 'next';
import {StaffConsole} from '@/components/staff-console';
import {origin} from '@/lib/core';
export const metadata:Metadata={title:'MOGCIAの管理画面',robots:{index:false,follow:false}};
export default function Page(){return <StaffConsole loginURL={`${origin}/login?intent=staff`}/>;}
