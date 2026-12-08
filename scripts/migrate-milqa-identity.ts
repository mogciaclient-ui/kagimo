import {readFile} from 'node:fs/promises';
import {transaction,closeDatabase} from '../src/lib/db';
// Separate additive migration: never invokes the old production role/password migration.
if(!process.argv.includes('--apply'))console.log('Dry run: adds only milqa_session_proofs, milqa_login_proofs, milqa_oidc_grants. Pass --apply to apply.');
else try{await transaction(async db=>{
 await db.query('SELECT pg_advisory_xact_lock(487001,8)');
 await db.query(await readFile(new URL('../db/008-milqa-identity.sql',import.meta.url),'utf8'));
});console.log('milqa identity schema ready');}finally{await closeDatabase();}
