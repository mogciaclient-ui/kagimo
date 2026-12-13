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
 const person=(await db.query<{id:string}>("INSERT INTO users(name,email) VALUES('Native signal','native-signal@example.invalid') RETURNING id")).rows[0].id;
 const second=(await db.query<{id:string}>("INSERT INTO organizations(name) VALUES('B社') RETURNING id")).rows[0].id;
 await db.query("INSERT INTO subscriptions(organization_id,product_id,starts_on) VALUES($1,'signal','2020-01-01')",[second]);
 for(const id of [org,second]){const member=(await db.query<{id:string}>('INSERT INTO memberships(organization_id,user_id) VALUES($1,$2) RETURNING id',[id,person])).rows[0].id;await db.query("INSERT INTO product_roles(membership_id,product,role) VALUES($1,'signal','viewer')",[member]);}
 for(const product of ['signal','upmo','milqa']){
  if(product!=='signal')await db.query('INSERT INTO subscriptions(organization_id,product_id,starts_on) VALUES($1,$2,\'2020-01-01\')',[org,product]);
  await db.query('INSERT INTO invitations(organization_id,name,email,roles,token_hash,reset_user_id) VALUES($1,$2,$3,$4,$5,$6)',[org,`Native ${product}`,`native-${product}@example.invalid`,JSON.stringify({[product]:'viewer'}),hash(`native-${product}-invitation`),product==='signal'?person:null]);
 }
}finally{await db.close();}
