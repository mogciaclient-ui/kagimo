import type {PoolConfig} from 'pg';

export function databaseOptions(env:NodeJS.ProcessEnv):PoolConfig {
 const ca=env.DATABASE_SSL_CA?.replace(/\\n/g,'\n');
 let connectionString=env.DATABASE_URL;
 if(ca){
  if(!ca.includes('-----BEGIN CERTIFICATE-----'))throw new Error('Invalid database CA');
  const url=new URL(connectionString||'');
  // pg-connection-string SSL options otherwise replace the explicit verified CA.
  for(const name of ['sslmode','sslrootcert','sslcert','sslkey'])url.searchParams.delete(name);
  connectionString=url.href;
 }
 return {connectionString,max:env.VERCEL?3:10,connectionTimeoutMillis:10000,idleTimeoutMillis:10000,
  ...(ca?{ssl:{ca,rejectUnauthorized:true}}:{})};
}
