import {workspaceManagementToken,customerIdentityToken} from '../src/lib/signal-identity-client';
import {requestSignalWorkspaces} from '../src/lib/signal-workspaces';
const endpoint='https://signal-tool.com/api/management/workspace-links';
async function main(){
 const [actor,organizationId,expectedWorkspace]=process.argv.slice(2);
 if(![actor,organizationId,expectedWorkspace].every(v=>/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v||'')))throw Error('check_configuration');
 const invalid=JSON.stringify({action:'invalid'}),unknown='00000000-0000-4000-8000-000000000000';
 const post=(body:string,token?:string)=>fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body,redirect:'error',signal:AbortSignal.timeout(15000)});
 const unsigned=await post(invalid);
 const signed=await post(invalid,workspaceManagementToken(unknown,new Date(),invalid));
 const wrongAudience=await post(invalid,customerIdentityToken(unknown,new Date(),invalid));
 const payload=JSON.stringify({action:'list',organizationId,search:''});
 const unauthorized=await post(payload,workspaceManagementToken(unknown,new Date(),payload));
 const tampered=await post(payload+' ',workspaceManagementToken(actor,new Date(),payload));
 const statuses={unsigned:unsigned.status,signedInvalidInput:signed.status,wrongAudience:wrongAudience.status,unauthorizedActor:unauthorized.status,tamperedBody:tampered.status};
 console.log(JSON.stringify({workspaceConnection:statuses}));
 if(JSON.stringify(statuses)!==JSON.stringify({unsigned:403,signedInvalidInput:400,wrongAudience:403,unauthorizedActor:403,tamperedBody:403}))throw Error('connection_status');
 const result=await requestSignalWorkspaces({user_id:actor,role:'owner',products:[],auth_at:new Date()},{action:'list',organizationId,search:''});
 if(!('current' in result)||result.current?.id!==expectedWorkspace)throw Error('binding_mismatch');
 console.log(JSON.stringify({workspaceConnection:{authenticatedList:true,existingBindingMatches:true}}));
}
main().catch(()=>{console.log(JSON.stringify({workspaceConnectionCheckFailed:true}));process.exitCode=1;});
