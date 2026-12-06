import {generateKeyPairSync,randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const [project,confirmation]=process.argv.slice(2);
if(!project||!/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(project)||confirmation!=='--create-first-versions')throw new Error('Usage: node --import tsx scripts/provision-oidc-secrets.ts PROJECT --create-first-versions');
const names=['kagimo-oidc-jwks','kagimo-oidc-cookie-keys'];
for(const name of names){
 const result=spawnSync('gcloud',['secrets','versions','list',name,`--project=${project}`,'--format=json','--quiet'],{encoding:'utf8'});
 if(result.status!==0)throw new Error('Secret containers must exist and be accessible');
 if(JSON.parse(result.stdout).length)throw new Error('Existing key versions detected; use a reviewed key rotation instead');
}
const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const values=[JSON.stringify({keys:[{...privateKey.export({format:'jwk'}),kid:randomBytes(12).toString('hex'),alg:'RS256',use:'sig'}]}),randomBytes(48).toString('base64url')];
for(let index=0;index<names.length;index++){
 const result=spawnSync('gcloud',['secrets','versions','add',names[index],`--project=${project}`,'--data-file=-','--format=value(name)','--quiet'],{input:values[index],encoding:'utf8'});
 if(result.status!==0)throw new Error(`Secret version creation failed for ${names[index]}; inspect version metadata before retry`);
 console.log(`${names[index]}: ${result.stdout.trim()}`);
}
console.log('Initial OIDC key versions created; no secret values were printed');
