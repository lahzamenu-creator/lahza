import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import pg from 'pg';
import {pgConfig} from '../lib/pg-config.mjs';

const bundledCA=readFileSync(new URL('../prod-ca-2021.crt',import.meta.url),'utf8');

test('remote database verification loads the bundled Supabase CA by default',()=>{
 const env=process.env.PG_SSL_CA_FILE,mode=process.env.PGSSLMODE;
 delete process.env.PG_SSL_CA_FILE;
 process.env.PGSSLMODE='no-verify';
 try{
  const cfg=pgConfig('postgresql://app:pw@db.example.test:5432/db?sslmode=require','test');
  const client=new pg.Client(cfg);
  assert.equal(cfg.ssl.rejectUnauthorized,true);
  assert.equal(cfg.ssl.ca,bundledCA);
  assert.equal(client.connectionParameters.ssl.rejectUnauthorized,true);
  assert.equal(client.connectionParameters.ssl.ca,bundledCA);
  assert.equal(client.connectionParameters.host,'db.example.test');
 }finally{
  if(env===undefined)delete process.env.PG_SSL_CA_FILE;else process.env.PG_SSL_CA_FILE=env;
  if(mode===undefined)delete process.env.PGSSLMODE;else process.env.PGSSLMODE=mode;
 }
});

test('URL cannot redirect connection or weaken TLS',()=>{
 for(const q of ['sslmode=disable','sslmode=no-verify','sslmode=require&sslmode=disable','host=evil.example','hostaddr=1.2.3.4','sslrootcert=/tmp/fake','ssl=false','options=-c%20role%3Dadmin'])
  assert.throws(()=>pgConfig('postgresql://app@db.example.test/db?'+q,'test'),q);
});

test('local database access requires explicit local mode',()=>{
 const old=process.env.LAHZA_ENV;
 try{
  process.env.LAHZA_ENV='production';
  assert.throws(()=>pgConfig('postgresql://u@127.0.0.1:55439/test','test'));
  process.env.LAHZA_ENV='local';
  assert.equal(pgConfig('postgresql://u@127.0.0.1:55439/test','test').ssl,false);
 }finally{
  if(old===undefined)delete process.env.LAHZA_ENV;else process.env.LAHZA_ENV=old;
 }
});
