import './seed';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {readFile} from 'node:fs/promises';
import {hash} from '../src/lib/core';
import {registerUpmoProduct} from '../src/lib/upmo-registration';
import {registerMilqaProduct} from '../src/lib/milqa-registration';
const db=new PGlite('.local/e2e-db',{extensions:{pgcrypto}});
try{
 for(const file of ['008-milqa-identity','009-milqa-session-window','011-upmo-identity'])await db.exec(await readFile(`db/${file}.sql`,'utf8'));
 await registerUpmoProduct(db as any,process.env);await registerMilqaProduct(db as any,process.env);
 const org=(await db.query<{id:string}>("SELECT id FROM organizations WHERE name='MOGCIA'")).rows[0].id;
 for(const product of ['signal','upmo','milqa']){
  if(product!=='signal')await db.query('INSERT INTO subscriptions(organization_id,product_id,starts_on) VALUES($1,$2,\'2020-01-01\')',[org,product]);
  await db.query('INSERT INTO invitations(organization_id,name,email,roles,token_hash) VALUES($1,$2,$3,$4,$5)',[org,`Native ${product}`,`native-${product}@example.invalid`,JSON.stringify({[product]:'viewer'}),hash(`native-${product}-invitation`)]);
 }
}finally{await db.close();}
