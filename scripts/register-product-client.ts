import {readFile} from 'node:fs/promises';
import {query,closeDatabase} from '../src/lib/db';
import {hash} from '../src/lib/core';
const [product,clientId,file]=process.argv.slice(2);
if(!product||!clientId||!file)throw new Error('Usage: register-product-client.ts PRODUCT CLIENT_ID PRIVATE_SECRET_FILE');
try{const key=(await readFile(file,'utf8')).trim();if(key.length<43)throw new Error('Use at least 32 random bytes encoded as base64url');
 await query('INSERT INTO product_api_clients(client_id,product_id,secret_hash) VALUES($1,$2,$3)',[clientId,product,hash(key)]);console.log('Product client registered; existing credentials were not replaced');}finally{await closeDatabase();}
