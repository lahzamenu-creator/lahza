// Draft integration: disabled unless explicitly enabled; never add secrets to browser code.
import pg from 'pg';
import { ownerPgConfig } from './owner-db-config.mjs';
import { HttpError, json } from './http.mjs';
import { verifyOwnerToken, verifyOwnerEmailCode } from './owner-auth.mjs';
import { createOwnerDb } from './owner-db.mjs';
import { makeOwnerProvision } from './owner-provision.mjs';
import { makeManagerRecovery, makeRecoveryCodeRequest } from './owner-recovery.mjs';
let db;
function ensureAuthEnabled() { if(process.env.OWNER_AUTH_ENABLED==='false') throw new HttpError(503,'owner_auth_disabled'); }
function ensureOnboardingEnabled() { if(process.env.OWNER_ONBOARDING_ENABLED!=='true') throw new HttpError(503,'onboarding_disabled'); }
function ownerDb() {
  if(db) return db;
  const url=process.env.OWNER_DATABASE_URL;
  if(!url) throw new HttpError(503,'owner_database_unconfigured');
  const pool=new pg.Pool({...ownerPgConfig(url),max:2});
  db=createOwnerDb(pool);return db;
}
async function safeDb(call) { try{return await call()}catch(e){if(e instanceof HttpError || ['23505','P0001','P0002'].includes(e?.code))throw e;throw new HttpError(503,'owner_database_unavailable')} }
export async function ownerVenue(ctx) {
  ensureAuthEnabled();const owner=await verifyOwnerToken(ctx.request);
  const venue=await safeDb(()=>ownerDb().lookupVenue(owner));
  if(!venue)throw new HttpError(404,'owner_venue_missing');
  return json(200,{venue});
}
export async function provisionVenue(ctx) {
  ensureOnboardingEnabled();return makeOwnerProvision({verify:verifyOwnerEmailCode,recordVerifiedSignup:input=>safeDb(()=>ownerDb().recordVerifiedSignup(input)),createVenue:input=>safeDb(()=>ownerDb().createVenue(input))})(ctx);
}
function ensureRecoveryEnabled() {
  ensureAuthEnabled();
  if(process.env.OWNER_RECOVERY_ENABLED!=='true')throw new HttpError(503,'email_recovery_unconfigured');
}
async function reserveRecovery(owner,kind) {
  try {await safeDb(()=>ownerDb().reserveRecoveryAttempt(owner,kind))}
  catch(e){if(e?.code==='P0001')throw new HttpError(429,'too_many_attempts');if(e?.code==='P0002')throw new HttpError(404,'recovery_unavailable');throw e}
}
export async function startManagerRecovery(ctx) {
  ensureRecoveryEnabled();
  return makeRecoveryCodeRequest({lookupVenue:owner=>safeDb(()=>ownerDb().lookupVenue(owner)),reserveAttempt:reserveRecovery})(ctx);
}
export async function recoverManager(ctx) {
  ensureRecoveryEnabled();
  return makeManagerRecovery({reserveAttempt:reserveRecovery,resetManager:input=>safeDb(()=>ownerDb().resetManager(input))})(ctx);
}
