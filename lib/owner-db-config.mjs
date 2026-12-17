// Draft-only configuration for the separate onboarding database connection.
// Reject URL query overrides before handing a connection string to pg.
import {readPgCa} from './pg-ca.mjs';
import {HttpError} from './http.mjs';
export function ownerPgConfig(raw,{env=process.env,readFile}={}) {
 let u;try{u=new URL(raw)}catch{throw new HttpError(503,'owner_database_unconfigured')}
 if(!['postgres:','postgresql:'].includes(u.protocol)||!u.hostname||!u.username||u.hash||!u.pathname||u.pathname==='/')throw new HttpError(503,'owner_database_unconfigured');
 for(const [key,value] of u.searchParams){
   if(key!=='sslmode'||!['require','verify-full'].includes(value))throw new HttpError(503,'owner_database_unconfigured');
 }
 if(u.searchParams.getAll('sslmode').length>1)throw new HttpError(503,'owner_database_unconfigured');
 u.searchParams.delete('sslmode');
 const local=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
 if(local && env.LAHZA_ENV!=='local')throw new HttpError(503,'owner_database_unconfigured');
 if(local)return {connectionString:u.toString(),ssl:false};
 let ca;try{ca=readPgCa({env,readFile})}catch{throw new HttpError(503,'owner_database_tls_unconfigured')}
 return {connectionString:u.toString(),ssl:{ca,rejectUnauthorized:true}};
}
