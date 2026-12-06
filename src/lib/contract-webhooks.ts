import type {PoolClient} from 'pg';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {HttpError} from './core';
export async function enqueueContractWebhook(db:PoolClient,subscription:{id:string;organization_id:string;product_id:string;revision:number}){
 await db.query(`INSERT INTO webhook_outbox(product_id,organization_id,subscription_id,revision,payload)
 SELECT $1,$2,$3,$4,$5 WHERE EXISTS(SELECT 1 FROM product_webhooks WHERE product_id=$1 AND enabled) ON CONFLICT(subscription_id,revision) DO NOTHING`,[subscription.product_id,subscription.organization_id,subscription.id,subscription.revision,JSON.stringify({type:'subscription.updated',organization_id:subscription.organization_id,product_id:subscription.product_id,subscription_id:subscription.id,revision:subscription.revision})]);
}
export function webhookSignature(secret:string,timestamp:string,id:string,body:string){return createHmac('sha256',secret).update(`${timestamp}.${id}.${body}`).digest('hex');}
export function verifyWebhook(secret:string,timestamp:string,id:string,body:string,signature:string,now=Date.now()){
 if(secret.length<43||!/^\d{10}$/.test(timestamp)||Math.abs(now-Number(timestamp)*1000)>300000||!/^v1=[a-f0-9]{64}$/.test(signature))throw new HttpError(401,'Webhookの署名を確認できません');
 const expected=webhookSignature(secret,timestamp,id,body);if(!timingSafeEqual(Buffer.from(expected),Buffer.from(signature.slice(3))))throw new HttpError(401,'Webhookの署名を確認できません');
}
