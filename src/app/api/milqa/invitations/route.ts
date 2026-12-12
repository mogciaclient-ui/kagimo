import type {NextRequest} from 'next/server';
import {boundedText} from '../../../../lib/request-body';
import {HttpError} from '../../../../lib/core';
import {inviteMilqaEmployee} from '../../../../lib/milqa-invitations';
export const runtime='nodejs';
export async function POST(req:NextRequest){try{
 const authorization=req.headers.get('authorization')||'';
 if(!authorization.startsWith('Bearer ')||authorization.length>16384)throw new HttpError(401,'本人確認が必要です');
 const input=JSON.parse(await boundedText(req,4000));
 if(!input||typeof input!=='object'||Array.isArray(input))throw new HttpError(400,'入力を確認してください');
 return Response.json(await inviteMilqaEmployee(authorization.slice(7),input),{headers:{'Cache-Control':'no-store'}});
 }catch(e){return Response.json({error:e instanceof HttpError?e.message:'招待を完了できませんでした'},{status:e instanceof HttpError?e.status:400,headers:{'Cache-Control':'no-store'}});}}
