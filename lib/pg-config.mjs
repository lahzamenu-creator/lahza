import { readFileSync } from 'node:fs';

// Draft hardening: remote TLS must verify the certificate and hostname. URL query
// parameters may not override host, credentials, TLS or other pg configuration.
export function pgConfig(url, name) {
  if(!url)throw new Error(`${name} is not configured`);
  let u;try{u=new URL(url)}catch{throw new Error(`${name} has an invalid connection string`)}
  if(!['postgres:','postgresql:'].includes(u.protocol)||!u.hostname||!u.username||!u.pathname||u.pathname==='/'||u.hash)throw new Error(`${name} has an invalid connection string`);
  for(const [key,value] of u.searchParams){if(key!=='sslmode'||!['require','verify-full'].includes(value))throw new Error(`${name} contains an unsupported connection option`)}
  if(u.searchParams.getAll('sslmode').length>1)throw new Error(`${name} contains an unsupported connection option`);
  u.searchParams.delete('sslmode');
  const local=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
  if(local && process.env.LAHZA_ENV!=='local')throw new Error(`${name} local connection requires LAHZA_ENV=local`);
  let ssl=false;
  if(!local){
    ssl={rejectUnauthorized:true};
    if(process.env.PG_SSL_CA_FILE){try{const ca=readFileSync(process.env.PG_SSL_CA_FILE,'utf8');if(!/-----BEGIN CERTIFICATE-----/.test(ca))throw Error();ssl.ca=ca}catch{throw new Error('PG_SSL_CA_FILE is invalid or unreadable')}}
  }
  return {connectionString:u.toString(),ssl};
}

export function requireSafeEnv() {
  const env = process.env.LAHZA_ENV;
  if (!['local', 'staging'].includes(env)) {
    throw new Error(`LAHZA_ENV لازم يبقى local أو staging (الحالي: ${env ?? 'فاضي'}). الاختبارات مش بتشتغل على الإنتاج.`);
  }
}
