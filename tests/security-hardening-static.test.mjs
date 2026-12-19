import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');

test('Vercel headers include CSP and restrictive Permissions-Policy',()=>{
 const config=JSON.parse(read('../vercel.json'));
 const headers=config.headers.flatMap(x=>x.headers);
 const csp=headers.find(x=>x.key==='Content-Security-Policy')?.value||'';
 const pp=headers.find(x=>x.key==='Permissions-Policy')?.value||'';
 assert.match(csp,/default-src 'self'/);assert.match(csp,/object-src 'none'/);assert.match(csp,/frame-ancestors 'none'/);
 assert.match(pp,/camera=\(\)/);assert.match(pp,/microphone=\(\)/);assert.match(pp,/geolocation=\(\)/);
});

test('production platform admin MFA is mandatory and staff login does not reveal venue existence',()=>{
 const platform=read('../lib/platform.mjs'),staff=read('../lib/staff.mjs');
 assert.match(platform,/VERCEL==='1'&&!totpSecret/);assert.match(platform,/verifyPlatformTotp\(body\.totp,totpSecret\)/);
 assert.match(staff,/restaurant_not_found','restaurant_suspended/);assert.match(staff,/401, \{ error: 'invalid_credentials' \}/);
});
