import test from 'node:test';
import assert from 'node:assert/strict';
import {databaseOptions} from '../src/lib/database-options';

test('custom database CA keeps verification enabled and cannot be replaced by URL SSL flags',()=>{
 const config=databaseOptions({NODE_ENV:'production',VERCEL:'1',DATABASE_URL:'postgresql://runtime:fixture@db.example/postgres?sslmode=no-verify&sslrootcert=untrusted&application_name=kagimo',DATABASE_SSL_CA:'-----BEGIN CERTIFICATE-----\\nfixture\\n-----END CERTIFICATE-----'});
 const url=new URL(config.connectionString!);
 assert.equal(url.searchParams.has('sslmode'),false);assert.equal(url.searchParams.has('sslrootcert'),false);
 assert.equal(url.searchParams.get('application_name'),'kagimo');
 assert.equal(typeof config.ssl==='object'&&config.ssl.rejectUnauthorized,true);assert.equal(config.max,3);
 assert.throws(()=>databaseOptions({NODE_ENV:'production',DATABASE_SSL_CA:'invalid',DATABASE_URL:'postgresql://db.example/postgres'}));
});
