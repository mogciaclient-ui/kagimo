import pg from 'pg';
import {readFile} from 'node:fs/promises';
const ownerURL=process.env.DATABASE_URL;
const runtimeURL=process.env.RUNTIME_DATABASE_URL;
if(!ownerURL||!runtimeURL)throw new Error('Owner and runtime database secrets are required');
const owner=new URL(ownerURL),runtime=new URL(runtimeURL);
if(owner.username!=='postgres'||runtime.username!=='kagimo_runtime'||owner.pathname!=='/kagimo'||runtime.pathname!==owner.pathname||runtime.hostname!==owner.hostname||runtime.search!==owner.search)throw new Error('Expected separate kagimo owner/runtime users on the same database');
if(!runtime.password)throw new Error('Runtime password is required');
const pool=new pg.Pool({connectionString:ownerURL,max:1});
const client=await pool.connect();
try{
 await client.query('BEGIN');
 await client.query('SELECT pg_advisory_xact_lock(487001,2)');
 await client.query(`REVOKE ALL ON DATABASE kagimo FROM PUBLIC; REVOKE CREATE ON SCHEMA public FROM PUBLIC`);
 const existing=await client.query(`SELECT 1 FROM pg_roles WHERE rolname='kagimo_runtime'`);
 if(!existing.rowCount)await client.query('CREATE ROLE kagimo_runtime LOGIN');
 // SQL parameters cannot represent a role password in ALTER ROLE. Quote as a SQL literal on the server.
 const {rows}=await client.query('SELECT quote_literal($1) AS password',[decodeURIComponent(runtime.password)]);
 await client.query(`ALTER ROLE kagimo_runtime WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD ${rows[0].password}`);
 const memberships=await client.query(`SELECT parent.rolname FROM pg_auth_members m JOIN pg_roles parent ON parent.oid=m.roleid JOIN pg_roles child ON child.oid=m.member WHERE child.rolname='kagimo_runtime'`);
 if(memberships.rowCount)throw new Error('Runtime user has unexpected role memberships; review before migration');
 await client.query(await readFile(new URL('../db/001-init.sql',import.meta.url),'utf8'));
await client.query(await readFile(new URL('../db/002-contracts.sql',import.meta.url),'utf8'));
await client.query(await readFile(new URL('../db/003-contracts-step2.sql',import.meta.url),'utf8'));
await client.query(await readFile(new URL('../db/004-staff-auth-time.sql',import.meta.url),'utf8'));
await client.query(await readFile(new URL('../db/005-operations.sql',import.meta.url),'utf8'));
await client.query(await readFile(new URL('../db/006-staff-onboarding.sql',import.meta.url),'utf8'));
 await client.query(`GRANT CONNECT ON DATABASE kagimo TO kagimo_runtime;
  GRANT USAGE ON SCHEMA public TO kagimo_runtime;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO kagimo_runtime;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO kagimo_runtime;
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO kagimo_runtime;
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO kagimo_runtime;`);
 await client.query('COMMIT');
 console.log('Production schema and restricted runtime grants are ready');
}catch{
 await client.query('ROLLBACK');
 // Database errors can contain SQL text or credentials; keep deployment logs value-free.
 throw new Error('Production migration failed; transaction rolled back. Inspect privately without logging secrets.');
}finally{client.release();await pool.end();}
