import {customerIdentityToken,identityToken} from '../src/lib/signal-identity-client';
const endpoint='https://signal-tool.com/api/management/customer-identities';
async function main(){
 if(!process.env.SIGNAL_IDENTITY_PRIVATE_KEY||!process.env.SIGNAL_IDENTITY_KEY_ID){console.log(JSON.stringify({signingConfigurationAvailable:false}));process.exitCode=2;return;}
 const actor='00000000-0000-4000-8000-000000000000',invalid=JSON.stringify({operationId:'invalid'});
 const post=(body:string,token?:string)=>fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body,redirect:'error',signal:AbortSignal.timeout(15000)});
 const unsigned=await post(invalid);
 const signed=await post(invalid,customerIdentityToken(actor,new Date(),invalid));
 const wrongAudience=await post(invalid,identityToken(actor,new Date(),invalid));
 const payload=JSON.stringify({operationId:crypto.randomUUID(),organizationId:'00000000-0000-4000-8000-000000000001',subject:'00000000-0000-4000-8000-000000000002',name:'Denied connection check',email:'connection-check@example.invalid',enabled:true,role:'viewer'});
 const unauthorized=await post(payload,customerIdentityToken(actor,new Date(),payload));
 const tampered=await post(payload+' ',customerIdentityToken(actor,new Date(),payload));
 const result={unsigned:unsigned.status,signedInvalidInput:signed.status,wrongAudience:wrongAudience.status,unauthorizedActor:unauthorized.status,tamperedBody:tampered.status};
 console.log(JSON.stringify(result));
 if(JSON.stringify(result)!==JSON.stringify({unsigned:403,signedInvalidInput:400,wrongAudience:403,unauthorizedActor:403,tamperedBody:403}))process.exitCode=1;
}
main().catch(()=>{console.log(JSON.stringify({connectionCheckFailed:true}));process.exitCode=1;});
