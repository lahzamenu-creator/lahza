import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import pg from 'pg';
import {ownerPgConfig} from '../lib/owner-db-config.mjs';

const CA='/etc/ssl/certs/ca-certificates.crt';
const bundledCA=readFileSync(new URL('../prod-ca-2021.crt',import.meta.url),'utf8');

test('local connection is allowed only for explicitly local environment',()=>{
 const s='postgresql://local_onboarding@127.0.0.1:55439/lahza_disposable_test';
 assert.equal(ownerPgConfig(s,{env:{LAHZA_ENV:'local'}}).ssl,false);
 for(const env of [{},{LAHZA_ENV:'staging'},{LAHZA_ENV:'production'}])assert.throws(()=>ownerPgConfig(s,{env}));
 assert.equal(ownerPgConfig('postgresql://user@[::1]:5432/db',{env:{LAHZA_ENV:'local'}}).ssl,false);
});

test('remote connections load bundled Supabase CA by default and verify TLS',()=>{
 const url='postgresql://user:pw@db.example.test:5432/db?sslmode=require';
 const defaultCfg=ownerPgConfig(url,{env:{}});
 assert.equal(defaultCfg.ssl.rejectUnauthorized,true);
 assert.equal(defaultCfg.ssl.ca,bundledCA);
 assert.doesNotMatch(defaultCfg.connectionString,/sslmode/);
 const defaultClient=new pg.Client(defaultCfg);
 assert.equal(defaultClient.connectionParameters.ssl.rejectUnauthorized,true);
 assert.equal(defaultClient.connectionParameters.ssl.ca,bundledCA);
 const overridden=ownerPgConfig(url,{env:{PG_SSL_CA_FILE:CA}});
 assert.equal(overridden.ssl.rejectUnauthorized,true);
 assert.match(overridden.ssl.ca,/BEGIN CERTIFICATE/);
 assert.throws(()=>ownerPgConfig(url,{env:{PG_SSL_CA_FILE:'/missing'},readFile:()=> 'not a pem'}),e=>e.code==='owner_database_tls_unconfigured');
});

test('connection parameters cannot secretly redirect or override TLS',()=>{
 for(const q of ['host=other.example.test','hostaddr=1.2.3.4','sslmode=disable','sslmode=allow','sslmode=prefer','sslmode=no-verify','sslmode=require&sslmode=disable','sslrootcert=/tmp/evil','sslcert=/tmp/cert','options=-c%20role%3Dadmin','application_name=x'])
  assert.throws(()=>ownerPgConfig('postgresql://user@db.example.test:5432/db?'+q,{env:{PG_SSL_CA_FILE:CA}}),e=>e.code==='owner_database_unconfigured',q);
});

test('fails closed for bad protocol, invalid or absent user, missing DB or fragment',()=>{
 for(const url of ['ftp://user@db.test/name','postgresql://db.test/name','postgresql://user@db.test/','postgresql://user@db.test/name#fragment','oops'])
  assert.throws(()=>ownerPgConfig(url,{env:{PG_SSL_CA_FILE:CA}}));
});
