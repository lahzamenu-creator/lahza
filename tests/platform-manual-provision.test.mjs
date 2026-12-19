import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {generateManualInviteToken,acceptManualInvite} from '../lib/platform.mjs';
import {scopeFor} from '../lib/public-request-limit.mjs';
import {HttpError} from '../lib/http.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('invite token is high entropy, URL-safe, and only its SHA-256 hash is persisted',()=>{
  const a=generateManualInviteToken(),b=generateManualInviteToken();
  assert.match(a.token,/^[A-Za-z0-9_-]{43}$/);assert.notEqual(a.token,b.token);
  const hash=createHash('sha256').update(a.token).digest('hex');assert.match(hash,/^[0-9a-f]{64}$/);assert.notEqual(hash,a.token);
  const migration=read('db/migrations/0039_platform_manual_provision.sql');
  assert.match(migration,/token_hash text NOT NULL UNIQUE/);
  assert.match(migration,/expires_at>now\(\)/);
  assert.match(migration,/used_at IS NULL/);
  assert.match(migration,/FOR UPDATE/);
  assert.match(migration,/must_change_secret=false/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION app\.platform_accept_manual_invite\(text,text\) TO lahza_platform/);
  assert.match(migration,/platform_issue_manual_invite/);assert.match(migration,/manual_invite_reissue/);
});

test('invite acceptance has public-request throttling and only accepts a structurally valid token/password pair',async()=>{
  assert.equal(scopeFor('POST','/api/owner/invite/accept'),'owner-provision');
  const request=new Request('https://example.test/api/owner/invite/accept',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:'short',secret:'password123'})});
  await assert.rejects(acceptManualInvite({request}),e=>e instanceof HttpError&&e.status===422);
});

test('manual onboarding UI sends a link, never a temporary password',()=>{
  const page=read('public/admin.html'),invite=read('public/owner-invite.html');
  assert.match(page,/\/clients\/manual/);assert.match(page,/نسخ رابط الدعوة/);assert.match(page,/فتح واتساب لإرسال الدعوة/);
  assert.match(page,/expiry_hours:Number\(\$\('#mpExpiry'\)\.value\)/);assert.match(page,/إصدار رابط دعوة جديد/);
  assert.match(read('lib/router.mjs'),/clients\/\$\{ID\}\/invite/);
  assert.doesNotMatch(page,/credentials\.manager|temporary_password/);
  assert.match(invite,/history\.replaceState/);assert.match(invite,/\/api\/owner\/invite\/accept/);assert.match(invite,/new-password/);
  assert.match(read('lib/router.mjs'),/owner\/invite\/accept/);
});
