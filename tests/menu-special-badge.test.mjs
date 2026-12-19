import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../public/t.html',import.meta.url),'utf8');
test('إعلان الصنف وحده لا يعرض شارة عرض خاص؛ يلزم سعر أصلي أعلى من الحالي',()=>{
  assert.match(s,/offer \? tr\('عرض خاص','Special offer'\) : tr\('مقترح من المطعم','Restaurant pick'\)/);
  assert.match(s,/orig <= cur\) return null/);
});
