import {operationsStatus} from '@/lib/operations';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(){
 const headers={'Cache-Control':'no-store','X-Robots-Tag':'noindex'};
 try{
  const report=await operationsStatus();const {ready}=report;
  if(!ready)console.warn('operations_health_unready',JSON.stringify(report));
  return Response.json({ready},{status:ready?200:503,headers});
 }catch(error){
  const code=error&&typeof error==='object'&&'code' in error?String(error.code):'unknown';
  if(error instanceof Error&&/max clients|MaxClients|pool size|connection slots/i.test(error.message))console.error('operations_database_pool_capacity');
  console.error('operations_health_query_failed',/^[A-Z0-9_]{1,32}$/.test(code)?code:'unknown');
  return Response.json({ready:false},{status:503,headers});
 }
}
