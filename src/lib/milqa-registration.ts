import {milqaClient} from './milqa-identity';
type DB={query:(sql:string,values?:unknown[])=>Promise<{rows:any[];rowCount:number|null}>};
// Caller owns the transaction. No company, user, membership or permission is created here.
export async function registerMilqaProduct(db:DB,env:NodeJS.ProcessEnv){
 const client=milqaClient({...env,MILQA_OIDC_ENABLED:'1'})!;
 await db.query('SELECT pg_advisory_xact_lock(487001,8)');
 await db.query("INSERT INTO products(id,name,client_id,redirect_uris) VALUES('milqa','milqa.',$1,$2) ON CONFLICT(id) DO NOTHING",[client.client_id,JSON.stringify(client.redirect_uris)]);
 const product=(await db.query("SELECT * FROM products WHERE id='milqa' FOR UPDATE")).rows[0];
 if(product.client_id!==client.client_id||JSON.stringify(product.redirect_uris)!==JSON.stringify(client.redirect_uris))throw Error('Existing milqa registration differs; explicit review is required');
 await db.query("INSERT INTO entitlement_definitions(product_id,key,label,unit) VALUES('milqa','members','利用者数','人') ON CONFLICT DO NOTHING");
 return {id:'milqa',clientId:client.client_id,redirect:client.redirect_uris[0]};
}
