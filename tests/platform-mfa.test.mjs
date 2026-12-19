import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyPlatformTotp } from '../lib/platform.mjs';

test('platform TOTP checks RFC 6238 SHA-1 code and rejects malformed/stale codes',()=>{
  const secret='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(verifyPlatformTotp('287082',secret,59_000),true);
  assert.equal(verifyPlatformTotp('287083',secret,59_000),false);
  assert.equal(verifyPlatformTotp('287082',secret,59_000+120_000),false);
  assert.equal(verifyPlatformTotp('12ab82',secret,59_000),false);
  assert.equal(verifyPlatformTotp('287082','bad',59_000),false);
});
