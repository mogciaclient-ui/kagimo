import {operationsStatus} from '@/lib/operations';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(){
 const headers={'Cache-Control':'no-store','X-Robots-Tag':'noindex'};
 try{const {ready}=await operationsStatus();return Response.json({ready},{status:ready?200:503,headers});}catch{return Response.json({ready:false},{status:503,headers});}
}
