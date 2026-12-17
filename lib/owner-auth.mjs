// Verify the owner's Supabase access token with Supabase itself, never by decoding it locally.
// This identity is neither a platform administrator nor a restaurant staff session.
import { HttpError, json } from './http.mjs';
import { ownerPgConfig } from './owner-db-config.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function publicAuthConfig(env) {
  const raw = env.LAHZA_AUTH_URL || '', key = env.LAHZA_AUTH_PUBLIC_KEY || '';
  let u; try { u=new URL(raw); } catch { throw new HttpError(503,'owner_auth_unconfigured'); }
  if(u.protocol!=='https:' || !/^[a-z0-9-]+\.supabase\.co$/.test(u.hostname) || u.username || u.password || u.port || u.pathname!=='/' || u.search || u.hash) throw new HttpError(503,'owner_auth_unconfigured');
  let isPublic=key.startsWith('sb_publishable_');
  if(!isPublic && key.split('.').length===3) { try { isPublic=JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString()).role==='anon'; } catch {} }
  if(!isPublic) throw new HttpError(503,'owner_auth_unconfigured');
  return {url:u.origin,key};
}
export async function verifyOwnerToken(request, { env=process.env, fetchFn=fetch } = {}) {
  const header=request.headers.get('authorization') || '';
  const match=/^Bearer ([A-Za-z0-9._~-]{1,4096})$/i.exec(header);
  if(!match) throw new HttpError(401,'owner_login_required');
  const {url,key}=publicAuthConfig(env);
  let response;
  try { response=await fetchFn(`${url}/auth/v1/user`,{method:'GET',headers:{apikey:key,authorization:`Bearer ${match[1]}`},redirect:'error',signal:AbortSignal.timeout(8000)}); }
  catch { throw new HttpError(503,'owner_auth_unavailable'); }
  if(response.status===401 || response.status===403) throw new HttpError(401,'owner_login_required');
  if(!response.ok) throw new HttpError(503,'owner_auth_unavailable');
  let user;try{user=await response.json()}catch{throw new HttpError(503,'owner_auth_unavailable')}
  if(!uuid.test(user?.id || '') || typeof user?.email !== 'string' || !user.email.includes('@') || user.email.length>254 || !user.email_confirmed_at || !Number.isFinite(Date.parse(user.email_confirmed_at))) throw new HttpError(401,'owner_email_not_verified');
  return {id:user.id.toLowerCase(),email:user.email};
}
export async function ownerSession(ctx) {
  if(process.env.OWNER_ONBOARDING_ENABLED!=='true') throw new HttpError(503,'onboarding_disabled');
  const owner = await verifyOwnerToken(ctx.request);
  return json(200,{owner});
}

export function ownerPublicConfig() {
  if(process.env.OWNER_ONBOARDING_ENABLED!=='true') throw new HttpError(503,'onboarding_disabled');
  if(!process.env.OWNER_DATABASE_URL) throw new HttpError(503,'owner_database_unconfigured');
  ownerPgConfig(process.env.OWNER_DATABASE_URL);
  return json(200, {
    ...publicAuthConfig(process.env),
    manager_recovery_enabled: process.env.OWNER_RECOVERY_ENABLED==='true',
  });
}

// Server-side signup proof: consume an email code with Supabase, then validate the
// returned access token through /user. Never trust a client bearer token as proof of
// mailbox possession when creating a venue. Do not log code or returned tokens.
export async function verifyOwnerEmailCode(request,body,{env=process.env,fetchFn=fetch}={}) {
  const email=typeof body?.email==='string'?body.email.trim():'';
  const code=body?.code;
  if(email.length>254||!/^\S+@\S+\.\S+$/.test(email)||typeof code!=='string'||!/^\d{6,8}$/.test(code))throw new HttpError(422,'invalid_email_code');
  const {url,key}=publicAuthConfig(env);let response;
  try{response=await fetchFn(`${url}/auth/v1/verify`,{method:'POST',headers:{apikey:key,'content-type':'application/json'},body:JSON.stringify({type:'email',email,token:code}),redirect:'error',signal:AbortSignal.timeout(8000)})}
  catch{throw new HttpError(503,'owner_auth_unavailable')}
  if(response.status===429)throw new HttpError(429,'too_many_attempts');
  if([400,401,403,404,422].includes(response.status))throw new HttpError(403,'invalid_email_code');
  if(!response.ok)throw new HttpError(503,'owner_auth_unavailable');
  let data;try{data=await response.json()}catch{throw new HttpError(503,'owner_auth_unavailable')}
  if(typeof data?.access_token!=='string'||!uuid.test(data?.user?.id||'')||typeof data.user.email!=='string'||data.user.email.toLowerCase()!==email.toLowerCase())throw new HttpError(403,'invalid_email_code');
  const authRequest=new Request('https://owner-session.invalid',{headers:{authorization:`Bearer ${data.access_token}`}});
  const owner=await verifyOwnerToken(authRequest,{env,fetchFn});
  if(owner.id!==data.user.id.toLowerCase()||owner.email.toLowerCase()!==email.toLowerCase())throw new HttpError(403,'invalid_email_code');
  return owner;
}
