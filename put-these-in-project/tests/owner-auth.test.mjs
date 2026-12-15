import {test} from 'node:test';import assert from 'node:assert/strict';import {verifyOwnerToken,ownerSession} from '../lib/owner-auth.mjs';
const env={LAHZA_AUTH_URL:'https://demo.supabase.co',LAHZA_AUTH_PUBLIC_KEY:'sb_publishable_test'};
const req=token=>new Request('https://example.test/api/owner/session',{headers:token?{authorization:'Bearer '+token}:{}});
const user={id:'12345678-1234-4234-8234-123456789abc',email:'owner@example.com',email_confirmed_at:'2026-01-01T12:00:00Z',user_metadata:{role:'admin',tenant_id:'forged'}};
test('verified identity comes only from auth response and ignores metadata',async()=>{let seen;const result=await verifyOwnerToken(req('a.b.c'),{env,fetchFn:async(url,opt)=>{seen={url,opt};return Response.json(user)}});assert.deepEqual(result,{id:user.id,email:user.email});assert.equal(seen.url,'https://demo.supabase.co/auth/v1/user');assert.equal(seen.opt.headers.authorization,'Bearer a.b.c');assert.equal(seen.opt.redirect,'error')});
test('rejects missing token, unverified email, bad identity and unauthorized tokens',async()=>{await assert.rejects(()=>verifyOwnerToken(req(),{env}),e=>e.status===401);for(const value of [{...user,email_confirmed_at:null},{...user,id:'not-a-uuid'}])await assert.rejects(()=>verifyOwnerToken(req('a.b.c'),{env,fetchFn:async()=>Response.json(value)}),e=>e.status===401);await assert.rejects(()=>verifyOwnerToken(req('a.b.c'),{env,fetchFn:async()=>new Response('',{status:401})}),e=>e.status===401)});
test('rejects secret keys and untrusted endpoints before network requests',async()=>{let called=false;for(const e of [{...env,LAHZA_AUTH_PUBLIC_KEY:'sb_secret_x'},{...env,LAHZA_AUTH_URL:'https://example.com'},{...env,LAHZA_AUTH_URL:'http://demo.supabase.co'}]) await assert.rejects(()=>verifyOwnerToken(req('a.b.c'),{env:e,fetchFn:async()=>{called=true}}),e=>e.status===503);assert.equal(called,false)});
test('auth service outage fails closed',async()=>{await assert.rejects(()=>verifyOwnerToken(req('a.b.c'),{env,fetchFn:async()=>{throw Error('fail')}}),e=>e.status===503)});
test('endpoint requires authorization',async()=>{await assert.rejects(()=>ownerSession({request:req()}),e=>e.status===401)});

test('public config refuses privileged keys and accepts public anon key',async()=>{
 const {publicAuthConfig}=await import('../lib/owner-auth.mjs');
 const jwt=role=>`e30.${Buffer.from(JSON.stringify({role})).toString('base64url')}.sig`;
 assert.equal(publicAuthConfig({...env,LAHZA_AUTH_PUBLIC_KEY:jwt('anon')}).key,jwt('anon'));
 assert.throws(()=>publicAuthConfig({...env,LAHZA_AUTH_PUBLIC_KEY:jwt('service_role')}),e=>e.status===503);
});
