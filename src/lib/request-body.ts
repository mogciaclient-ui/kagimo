import {HttpError} from './core';
export async function boundedText(request:Request,limit=100000){
 if(Number(request.headers.get('content-length')||0)>limit)throw new HttpError(413,'入力が大きすぎます');
 const reader=request.body?.getReader();if(!reader)return '';
 const chunks:Uint8Array[]=[];let length=0;
 try{while(true){const result=await reader.read();if(result.done)break;length+=result.value.byteLength;if(length>limit){await reader.cancel();throw new HttpError(413,'入力が大きすぎます');}chunks.push(result.value);}}finally{reader.releaseLock();}
 return Buffer.concat(chunks).toString('utf8');
}
export async function boundedJson(request:Request):Promise<Record<string,any>>{
 const input=await boundedText(request);let value;
 try{value=JSON.parse(input);}catch{throw new HttpError(400,'JSONを確認してください');}
 if(!value||typeof value!=='object'||Array.isArray(value))throw new HttpError(400,'入力を確認してください');return value;
}
