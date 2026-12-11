import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {query,closeDatabase} from '../src/lib/db';
import {integrationURL} from '../src/lib/integration-security';
import {origin} from '../src/lib/core';
const arg=(name:string)=>process.argv[process.argv.indexOf(name)+1];
if(!['--product','--org','--out'].every(flag=>process.argv.includes(flag)))throw Error('Use --product slug --org company-uuid --out protected-directory');
try{
 const product=(await query("SELECT p.id,c.config,o.client_id FROM products p JOIN product_connections c ON c.product_id=p.id JOIN oidc_clients o ON o.product_id=p.id WHERE p.id=$1 AND p.connection_type='gateway'",[arg('--product')])).rows[0];
 if(!product||!(await query('SELECT 1 FROM organizations WHERE id=$1',[arg('--org')])).rowCount)throw Error('Gateway and company must exist');
 const entry=integrationURL(product.config.entryUrl),target=integrationURL(product.config.targetUrl),out=arg('--out');await mkdir(out,{recursive:true,mode:0o700});
 const nginx=(await readFile('infra/gateway/nginx.conf.example','utf8')).replaceAll('crm.customer.example',entry.host).replace('proxy_ssl_name legacy.internal.example;',`proxy_ssl_name ${target.hostname};`).replaceAll('legacy.internal.example',target.host).replace(`proxy_pass https://${target.host};`,`proxy_pass ${target.href};`);
 const oauth=(await readFile('infra/gateway/oauth2-proxy.cfg.example','utf8')).replaceAll('https://www.kagimo.app',origin).replaceAll('crm.customer.example',entry.host);
 const files={'nginx.conf':nginx,'oauth2-proxy.cfg':oauth,'authorize.env':`KAGIMO_ISSUER=${origin}\nKAGIMO_ORGANIZATION_ID=${arg('--org')}\nKAGIMO_ORIGIN_HEALTH_URL=${target.href}\n`,'oauth2-proxy.env.example':`OAUTH2_PROXY_CLIENT_ID=${product.client_id}\nOAUTH2_PROXY_CLIENT_SECRET=REPLACE_WITH_ONE_TIME_SECRET\nOAUTH2_PROXY_COOKIE_SECRET=REPLACE_WITH_RANDOM_32_BYTE_BASE64\n`};
 for(const [name,value] of Object.entries(files))await writeFile(join(out,name),value,{mode:0o600,flag:'wx'});
 console.log('Gateway bundle exported from the registered connection. Set secrets separately and validate network restrictions before activation.');
}finally{await closeDatabase();}
