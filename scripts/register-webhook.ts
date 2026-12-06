import {query,closeDatabase} from '../src/lib/db';
import {webhookURL} from '../src/lib/webhook-delivery';
const [product,url,secretEnv]=process.argv.slice(2);
if(!product||!url||!/^WEBHOOK_SECRET_[A-Z0-9_]+$/.test(secretEnv||''))throw new Error('Usage: register-webhook.ts PRODUCT HTTPS_URL WEBHOOK_SECRET_PRODUCT');
webhookURL(url);
try{await query('INSERT INTO product_webhooks(product_id,url,secret_env) VALUES($1,$2,$3) ON CONFLICT(product_id) DO UPDATE SET url=$2,secret_env=$3,enabled=true',[product,url,secretEnv]);console.log('Webhook endpoint registered; secret values were not saved');}finally{await closeDatabase();}
