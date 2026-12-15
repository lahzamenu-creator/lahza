// Draft route is feature-gated; database integration and recovery require testing.
import { randomBytes } from 'node:crypto';
import { HttpError, readJson, json } from './http.mjs';
import { createInitialCredentials } from './initial-credentials.mjs';
function profile(body) {
  if (typeof body.full_name !== 'string' || typeof body.phone !== 'string') throw new HttpError(422,'invalid_profile');
  const name=body.full_name.trim(), phone=body.phone.trim().replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776)).replace(/[\s()-]/g,'');
  if(name.length<2 || name.length>60 || !/^\+?[0-9]{7,20}$/.test(phone)) throw new HttpError(422,'invalid_profile');
  return {name,phone};
}
// `createVenue` must use an isolated, dedicated database role and resolve only after commit.
export function makeOwnerProvision({verify,createVenue,recordVerifiedSignup,credentials=createInitialCredentials,slug=()=>`lz-${randomBytes(10).toString('hex')}`}={}) {
  if(typeof verify!=='function'||typeof createVenue!=='function' || typeof recordVerifiedSignup!=='function') throw new Error('provision adapters required');
  return async function provision(ctx) {
    const body=await readJson(ctx.request,{maxBytes:2048});
    const data=profile(body);
    const owner=await verify(ctx.request,body);
    // A separate committed transaction records progress even if creation fails.
    await recordVerifiedSignup({owner,fullName:data.name,phone:data.phone});
    const secret=await credentials();
    let venue;
    try {
      venue=await createVenue({owner,fullName:data.name,phone:data.phone,slug:slug(),venueName:`مكان ${data.name}`,hashes:secret.forStorage});
    } catch(e) {
      if(e?.code==='23505') throw new HttpError(409,'owner_or_venue_exists');
      throw e;
    }
    // The adapter MUST NOT log or persist plaintext. Response contains one-time secrets.
    return json(201,{venue:{id:venue.id,slug:venue.slug,trial_ends_at:venue.trialEndsAt},credentials:secret.forOwner});
  };
}
