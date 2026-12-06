import {Approval} from '@/components/approval';
export default async function Page({params}:{params:Promise<{id:string}>}){const {id}=await params;return <Approval id={id}/>;}
