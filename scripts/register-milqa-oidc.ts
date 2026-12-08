import {milqaClient} from '../src/lib/milqa-identity';
import {registerMilqaProduct} from '../src/lib/milqa-registration';
import {transaction,closeDatabase} from '../src/lib/db';
const client=milqaClient({...process.env,MILQA_OIDC_ENABLED:'1'})!;
if(!process.argv.includes('--apply')){
 console.log(JSON.stringify({dryRun:true,product:'milqa',clientId:client.client_id,redirect:client.redirect_uris[0],grants:['authorization_code'],permissionsCreated:false}));
}else{
 try{console.log(JSON.stringify(await transaction(db=>registerMilqaProduct(db,process.env))));}finally{await closeDatabase();}
}
