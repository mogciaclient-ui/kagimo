import {signalAccess} from '../src/lib/signal-access';
import {requestSignalWorkspaces} from '../src/lib/signal-workspaces';
import {closeDatabase} from '../src/lib/db';
async function main(){
 const subject=process.argv[2];if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(subject||''))throw Error('check_configuration');
 const access=await signalAccess(subject,undefined,{...process.env,SIGNAL_OPERATOR_ACCESS_ENABLED:'1'});
 if(!access?.operator||!access.organizations.length)throw Error('owner_access_missing');
 // Current Signal accepts at most 100 organization claims; never silently truncate.
 if(access.organizations.length>100)throw Error('signal_pagination_required');
 const actor={user_id:subject,role:'owner',products:[],auth_at:new Date()};let connected=0;
 for(const organization of access.organizations){
  const result=await requestSignalWorkspaces(actor,{action:'list',organizationId:organization.id,search:''});
  if('current' in result&&result.current)connected++;
 }
 if(!connected)throw Error('no_connected_workspaces');
 console.log(JSON.stringify({operatorConnection:{activeOwner:true,eligibleCompanies:access.organizations.length,connectedCompanies:connected,signalManagementAuthorization:true}}));
}
main().catch(()=>{console.log(JSON.stringify({operatorConnectionCheckFailed:true}));process.exitCode=1;}).finally(closeDatabase);
