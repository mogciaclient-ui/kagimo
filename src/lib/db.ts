import pg from 'pg';
import {attachDatabasePool} from '@vercel/functions';
import {databaseOptions} from './database-options';
// Contract dates are calendar days, never instants in the server timezone.
pg.types.setTypeParser(1082,value=>value);
const globalDb = globalThis as unknown as { kagimoPool?: Promise<pg.Pool>; kagimoEmbedded?: {close:()=>Promise<void>} };
async function connect() {
  if(process.env.LOCAL_DATABASE==='embedded') {
    if(process.env.NODE_ENV==='production')throw new Error('Embedded database is development-only');
    const {mkdir}=await import('node:fs/promises');
    const {dirname}=await import('node:path');
    const path=process.env.LOCAL_DATABASE_PATH||'.local/db';
    if(path!=='memory://')await mkdir(dirname(path),{recursive:true});
    const {createPgConfig}=await import('@electric-sql/pglite/node-postgres');
    const {PGlite}=await import('@electric-sql/pglite');
    const {pgcrypto}=await import('@electric-sql/pglite/contrib/pgcrypto');
    const embedded=new PGlite(path,{extensions:{pgcrypto},parsers:{1082:value=>value}});globalDb.kagimoEmbedded=embedded;
    return new pg.Pool({...createPgConfig(embedded),max:1});
  }
  const pool=new pg.Pool(databaseOptions(process.env));
  pool.on('error',()=>console.error('database_idle_connection_closed'));
  if(process.env.VERCEL)attachDatabasePool(pool);
  return pool;
}
export function getPool() { return globalDb.kagimoPool ??= connect(); }
export async function closeDatabase(){
  if(globalDb.kagimoPool)await (await globalDb.kagimoPool).end();
  if(globalDb.kagimoEmbedded)await globalDb.kagimoEmbedded.close();
  globalDb.kagimoPool=undefined;globalDb.kagimoEmbedded=undefined;
}
export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, values: unknown[] = []) {
  return (await getPool()).query<T>(sql, values);
}
export async function transaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await (await getPool()).connect();
  try { await client.query('BEGIN'); const result = await fn(client); await client.query('COMMIT'); return result; }
  catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
