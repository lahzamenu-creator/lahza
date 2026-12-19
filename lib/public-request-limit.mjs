// Draft only. Direct-Vercel deployment requires edge-replaced forwarding headers.
// This is an application-layer budget, not a WAF or volumetric DDoS protection.
import {isIP} from 'node:net';import {createHmac} from 'node:crypto';import {withoutTenant} from './db.mjs';import {HttpError} from './http.mjs';
export function scopeFor(method,path){
 if(method!=='POST')return null;
 if(path==='/api/p/login')return 'platform-login';
 if(path==='/api/p/secret')return 'platform-secret';
 if(/^\/api\/s\/[a-z0-9][a-z0-9-]{1,38}[a-z0-9]\/login$/.test(path))return 'staff-login';
 if(/^\/api\/s\/[a-z0-9][a-z0-9-]{1,38}[a-z0-9]\/secret$/.test(path))return 'staff-secret';
 if(/^\/api\/s\/[a-z0-9][a-z0-9-]{1,38}[a-z0-9]\/upload$/.test(path))return 'upload';
 if(/^\/api\/t\/[A-Za-z0-9_-]{22}\/join$/.test(path))return 'table-join';
 if(/^\/api\/t\/[A-Za-z0-9_-]{22}\/takeaway$/.test(path))return 'takeaway';
 if(path==='/api/owner/provision'||path==='/api/owner/invite/accept')return 'owner-provision';
 if(path==='/api/owner/recover-manager'||path==='/api/owner/recover-manager/code')return 'owner-recovery';
 return null;
}
const limits={'platform-login':30,'platform-secret':20,'staff-login':60,'staff-secret':60,'upload':30,'table-join':600,'table-join-table':40,'takeaway':30,'owner-provision':30,'owner-recovery':30};
export function canonicalIp(raw){
 if(typeof raw!=='string'||raw!==raw.trim()||raw.length>45)return null;
 const v=isIP(raw);if(v===4)return raw;if(v!==6)return null;
 // Canonicalize IPv6 aliases and group by /64 to reduce simple address rotation.
 const canonical=new URL(`http://[${raw}]/`).hostname.slice(1,-1).toLowerCase();
 if(canonical.startsWith('::ffff:')){
   const a=canonical.slice(7).split(':');if(a.length===2){const hi=parseInt(a[0],16),lo=parseInt(a[1],16);return [hi>>8,hi&255,lo>>8,lo&255].join('.')}
 }
 const halves=canonical.split('::');let groups;
 if(halves.length===2){const left=halves[0]?halves[0].split(':'):[],right=halves[1]?halves[1].split(':'):[];groups=[...left,...Array(8-left.length-right.length).fill('0'),...right]}
 else groups=canonical.split(':');
 return groups.slice(0,4).map(x=>parseInt(x,16).toString(16).padStart(4,'0')).join(':')+'::/64';
}
export function limitKey(request,scope,env=process.env,bucket=''){
 const mode=env.PUBLIC_RATE_LIMIT_MODE;
 if(mode==='local-test' && env.LAHZA_ENV==='local' && env.VERCEL!=='1'){} // synthetic requests only
 else if(!(mode==='vercel-direct' && env.VERCEL==='1' && env.LAHZA_ENV!=='local'))throw new HttpError(503,'request_protection_unconfigured');
 const secret=env.PUBLIC_RATE_LIMIT_HMAC_KEY||'';
 if(!/^[a-f0-9]{64,}$/i.test(secret)||secret.length%2!==0)throw new HttpError(503,'request_protection_unconfigured');
 const ip=canonicalIp(request.headers.get('x-forwarded-for'));
 if(!ip)throw new HttpError(503,'request_protection_unavailable');
 return createHmac('sha256',Buffer.from(secret,'hex')).update(`lahza-public-v1\0${scope}\0${ip}\0${bucket}`).digest('hex');
}
export async function protectPublicRequest(request,scope,{env=process.env,reserve}={}){
 // The local development server is not exposed and has no trustworthy proxy.
 if(env.LAHZA_ENV==='local' && env.VERCEL!=='1' && !env.PUBLIC_RATE_LIMIT_MODE)return;
 if(!limits[scope])throw new HttpError(503,'request_protection_unconfigured');
 const run=reserve||((hash,max,seconds)=>withoutTenant(async c=>(await c.query('SELECT app.reserve_public_request($1,$2,$3) AS ok',[hash,max,seconds])).rows[0]?.ok));
 const charge=async(key,max)=>{let allowed;try{allowed=await run(key,max,60)}catch{throw new HttpError(503,'request_protection_unavailable')};if(allowed!==true)throw new HttpError(429,'too_many_attempts')};
 if(scope==='table-join'){
   const match=/^\/api\/t\/([A-Za-z0-9_-]{22})\/join$/.exec(new URL(request.url).pathname);
   if(!match)throw new HttpError(503,'request_protection_unconfigured');
   // The table token is only HMAC input: never stored or logged in plaintext.
   // A broader network budget plus a narrower network/table budget balances a
   // crowded shared Wi-Fi against repeated guessing at a single table.
   const ipKey=limitKey(request,scope,env),tableKey=limitKey(request,'table-join-table',env,match[1]);
   await charge(ipKey,limits[scope]);
   await charge(tableKey,limits['table-join-table']);
   return;
 }
 const key=limitKey(request,scope,env);
 await charge(key,limits[scope]);
}
