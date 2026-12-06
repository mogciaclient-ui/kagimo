import {readFile} from 'node:fs/promises';
import {query,closeDatabase} from '../src/lib/db';
await query(await readFile(new URL('../db/001-init.sql',import.meta.url),'utf8'));
await query(await readFile(new URL('../db/002-contracts.sql',import.meta.url),'utf8'));
await query(await readFile(new URL('../db/003-contracts-step2.sql',import.meta.url),'utf8'));
await query(await readFile(new URL('../db/004-staff-auth-time.sql',import.meta.url),'utf8'));
await query(await readFile(new URL('../db/005-operations.sql',import.meta.url),'utf8'));
await query(await readFile(new URL('../db/006-staff-onboarding.sql',import.meta.url),'utf8'));
console.log('Database schema is ready.');await closeDatabase();
