import {readFile} from 'node:fs/promises';
import {upmoClient} from '../src/lib/upmo-identity';
import {registerUpmoProduct} from '../src/lib/upmo-registration';
import {transaction,closeDatabase} from '../src/lib/db';
const client=upmoClient({...process.env,UPMO_OIDC_ENABLED:'1'})!;
if(!process.argv.includes('--apply')){
 console.log(JSON.stringify({dryRun:true,product:'upmo',clientId:client.client_id,redirect:client.redirect_uris[0],grants:['authorization_code'],permissionsCreated:false,enabled:false}));
}else{
 try{
  const result=await transaction(async db=>{
   const schema=(await db.query('SELECT current_schema() AS schema')).rows[0].schema;
   if(schema!=='kagimo'&&!(process.env.LOCAL_DATABASE==='embedded'&&process.env.NODE_ENV!=='production'&&schema==='public'))throw Error('Expected dedicated kagimo private schema');
   if((await db.query('SELECT current_user AS role')).rows[0].role==='kagimo_runtime')throw Error('Use the migration owner, never the application runtime');
   await db.query(await readFile(new URL('../db/011-upmo-identity.sql',import.meta.url),'utf8'));
   if(schema==='kagimo')await db.query(await readFile(new URL('../infra/supabase/upmo-runtime.sql',import.meta.url),'utf8'));
   return registerUpmoProduct(db,process.env);
  });
  console.log(JSON.stringify({...result,enabled:false,permissionsCreated:false}));
 }finally{await closeDatabase();}
}
