import {redirect} from 'next/navigation';
import {Account} from '@/components/account';
import {session} from '@/lib/security';
import {query} from '@/lib/db';
import {HttpError} from '@/lib/core';
import {adminOrigin} from '@/lib/staff-auth';

export default async function Page(){
 let identity;
 try{identity=await session();}catch(error){if(!(error instanceof HttpError))throw error;}
 // Employee settings live in the management console. Keep enrolled non-employees'
 // existing security-settings links working without granting employee access.
 if(!identity||(await query("SELECT 1 FROM staff WHERE user_id=$1 AND status='active'",[identity.user_id])).rowCount){
  redirect(`${adminOrigin}/staff?section=account`);
 }
 return <Account/>;
}
