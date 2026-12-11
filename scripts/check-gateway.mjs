const arg=name=>process.argv[process.argv.indexOf(name)+1];
const gateway=arg('--gateway'),origin=arg('--origin');
if(!process.argv.includes('--gateway')||!process.argv.includes('--origin'))throw Error('Use --gateway https://entry --origin https://upstream, from outside the VM');
for(const value of [gateway,origin])if(new URL(value).protocol!=='https:')throw Error('HTTPS required');
for(const headers of [{},{'X-Kagimo-User':'forged','X-Kagimo-Email':'forged@example.invalid','X-Kagimo-Organization':'forged'}]){
 const response=await fetch(gateway,{headers,redirect:'manual',signal:AbortSignal.timeout(8000)});
 if(![302,303,401,403].includes(response.status))throw Error(`Unauthenticated gateway access unexpectedly returned ${response.status}`);
}
let denied=false;
try{const response=await fetch(origin,{redirect:'manual',signal:AbortSignal.timeout(8000)});denied=[401,403].includes(response.status);}catch{denied=true;}
if(!denied)throw Error('Origin bypass remains reachable: deny all source IPs except the VM before activation');
console.log('Unauthenticated/forged gateway requests denied; origin unavailable from this host. Confirm this run is outside the allowed VM and verify authenticated flows separately.');
