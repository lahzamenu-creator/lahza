// Draft only. The recovery feature is separately disabled until live email and abuse controls are reviewed.
import { randomBytes } from 'node:crypto';
import { HttpError, json, readJson } from './http.mjs';
import { publicAuthConfig, verifyOwnerToken } from './owner-auth.mjs';
import { hashSecret } from './passwords.mjs';

// The email comes only from the server-verified owner, never from request JSON.
// Supabase must issue and verify the code as type "email"; SMS AMR is irrelevant.
async function authRequest(path, body, {env=process.env,fetchFn=fetch}={}) {
  const {url,key}=publicAuthConfig(env);
  let response;
  try {response=await fetchFn(`${url}/auth/v1/${path}`,{method:'POST',headers:{apikey:key,'content-type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(8000)})}
  catch {throw new HttpError(503,'owner_auth_unavailable')}
  if(response.status===429)throw new HttpError(429,'too_many_attempts');
  if(path==='verify' && [400,401,403,404,422].includes(response.status))throw new HttpError(403,'invalid_email_code');
  if(!response.ok)throw new HttpError(503,'owner_auth_unavailable');
  try{return await response.json()}catch{throw new HttpError(503,'owner_auth_unavailable')}
}
export async function requestRecoveryCode(owner,options) {
  await authRequest('otp',{email:owner.email,create_user:false},options);
}
export async function verifyRecoveryCode(owner,code,options) {
  if(typeof code!=='string'||!/^\d{6,8}$/.test(code))throw new HttpError(422,'invalid_email_code');
  const response=await authRequest('verify',{type:'email',email:owner.email,token:code},options);
  const u=response?.user;
  if(typeof u?.id!=='string'||u.id.toLowerCase()!==owner.id||typeof u.email!=='string'||u.email.toLowerCase()!==owner.email.toLowerCase()||!u.email_confirmed_at||!Number.isFinite(Date.parse(u.email_confirmed_at)))throw new HttpError(403,'invalid_email_code');
}
export function makeRecoveryCodeRequest({verify=verifyOwnerToken,lookupVenue,reserveAttempt,sendCode=requestRecoveryCode}={}) {
  if(typeof lookupVenue!=='function'||typeof reserveAttempt!=='function')throw new Error('recovery adapters required');
  return async function start(ctx) {
    const owner=await verify(ctx.request);
    await readJson(ctx.request,{maxBytes:1024});
    if(!await lookupVenue(owner))throw new HttpError(404,'recovery_unavailable');
    await reserveAttempt(owner,'send');
    await sendCode(owner);
    return json(200,{ok:true});
  };
}
export function makeManagerRecovery({verify=verifyOwnerToken,verifyCode=verifyRecoveryCode,reserveAttempt,resetManager,secret=()=>randomBytes(18).toString('base64url'),hash=hashSecret}={}) {
  if(typeof resetManager!=='function'||typeof reserveAttempt!=='function')throw new Error('recovery adapters required');
  return async function recover(ctx) {
    const owner=await verify(ctx.request);
    const {code}=await readJson(ctx.request,{maxBytes:1024});
    if(typeof code!=='string'||!/^\d{6,8}$/.test(code))throw new HttpError(422,'invalid_email_code');
    await reserveAttempt(owner,'verify');
    await verifyCode(owner,code);
    const password=secret(),managerHash=await hash(password);
    let result;
    try {result=await resetManager({owner,managerHash})}
    catch(e){if(e?.code==='P0001')throw new HttpError(429,'recovery_cooldown');if(e?.code==='P0002')throw new HttpError(404,'recovery_unavailable');throw e}
    return json(200,{slug:result.slug,username:'manager',temporary_password:password});
  };
}
