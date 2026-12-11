import './seed';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {readFile} from 'node:fs/promises';
import {hash} from '../src/lib/core';
import {registerUpmoProduct} from '../src/lib/upmo-registration';
const db=new PGlite('.local/e2e-db',{extensions:{pgcrypto}});
try {
 await db.exec(await readFile('db/011-upmo-identity.sql','utf8'));
 await registerUpmoProduct(db as any,process.env);
 const org=(await db.query<{id:string}>("SELECT id FROM organizations WHERE name='MOGCIA'")).rows[0].id;
 await db.query("INSERT INTO subscriptions(organization_id,product_id,starts_on) VALUES($1,'upmo','2020-01-01')",[org]);
 await db.query(`INSERT INTO invitations(organization_id,name,email,roles,is_admin,token_hash) VALUES($1,'upmo確認','upmo@example.invalid','{"upmo":"viewer"}',false,$2)`,[org,hash('upmo-e2e-invitation')]);
}finally{await db.close();}
