import {requireOperationsSecret} from '@/lib/operations';
import {runMaintenance} from '@/lib/maintenance';
import {HttpError} from '@/lib/core';
export const runtime='nodejs';export const dynamic='force-dynamic';export const maxDuration=60;
export async function GET(request:Request){
 const headers={'Cache-Control':'no-store'};
 try{requireOperationsSecret(request.headers.get('authorization'));const result=await runMaintenance();console.info(JSON.stringify({event:'maintenance',...result}));return Response.json(result,{headers});}
 catch(e){const status=e instanceof HttpError?e.status:503;console.error(JSON.stringify({event:'maintenance_failure',status}));return Response.json({error:status===401?'unauthorized':'maintenance_unavailable'},{status,headers});}
}
