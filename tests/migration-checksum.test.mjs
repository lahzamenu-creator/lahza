// اختبارات checksum الـ migrations — عشان اختلاف سطور Windows (CRLF) ما يبظّشش
// الـ migration ولا يوقّف النشر على أي جهاز.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { canonicalChecksum, checksumVariants, checksumMatches } from '../lib/migration-checksum.mjs';

const SQL = 'CREATE TABLE app.demo (id uuid);\nINSERT INTO app.demo VALUES (1);\n';

test('checksum الـ migration واحد سواء الملف LF أو CRLF', () => {
  const lf = canonicalChecksum(SQL);
  const crlf = canonicalChecksum(SQL.replace(/\n/g, '\r\n'));
  assert.equal(lf, crlf, 'CRLF لازم يدّي نفس البصمة');
  assert.match(lf, /^[0-9a-f]{64}$/);
});

test('CRLF و LF بينتجوا نفس مجموعة المتغيّرات', () => {
  const lf = checksumVariants(SQL);
  const crlf = checksumVariants(SQL.replace(/\n/g, '\r\n'));
  assert.deepEqual([...lf].sort(), [...crlf].sort(), 'المتغيّرات لازم تكون متساوية');
});

test('بصمة قديمة مسجّلة (CRLF) بتتطابق مع الملف الحالي (LF)', () => {
  const stored = canonicalChecksum(SQL.replace(/\n/g, '\r\n'));
  assert.equal(checksumMatches(stored, SQL), true, 'لازم يتقبل البصمة القديمة');
});

test('بصمة مختلفة فعلًا (تعديل حقيقي) مش بتتطابق', () => {
  const stored = canonicalChecksum(SQL.replace(/\n/g, '\r\n'));
  const changed = canonicalChecksum(SQL + '-- تغيير\n');
  assert.equal(checksumMatches(stored, changed), false, 'التعديل الحقيقي لازم يترفض');
});

test('ملف 0026 المرفوع: البصمة canonical هي نفسها المسجّلة في الإنتاج', async () => {
  const sql = await readFile(new URL('../db/migrations/0026_takeaway.sql', import.meta.url), 'utf8');
  const sum = canonicalChecksum(sql);
  assert.equal(sum, 'cb98957b5acb64573eca20d2dba43532bbd43deefb5123b348848c049b0984fb');
  // نسخة CRLF (زي Windows) لازم تتطابق مع Canonical
  assert.equal(checksumMatches(sum, sql.replace(/\n/g, '\r\n')), true);
});

test('0026 مسجّلة في الإنتاج بالبصمة دي — الـ runner مش هيرفض التطبيق', async () => {
  // نفس البصمة اللي اتسجّلت في الإنتاج (app.schema_migrations).
  // لو الـ runner رفضها، معناه إن الملف اتعدّل بعد ما اتطبّق في الإنتاج،
  // وكل نشر هيفصل. البصمة دي لازم تفضل ثابتة — أي تعديل لازم يكون
  // في migration جديد، أو في ملف إعادة تطبيق منفصل (db/manual/).
  const sql = await readFile(new URL('../db/migrations/0026_takeaway.sql', import.meta.url), 'utf8');
  const PRODUCTION_CHECKSUM = 'cb98957b5acb64573eca20d2dba43532bbd43deefb5123b348848c049b0984fb';
  assert.equal(checksumMatches(PRODUCTION_CHECKSUM, sql), true,
    'الملف اتغيّر عن اللي اتسجّل في الإنتاج — ده يوقّف النشر كله');
});

test('كل ملفات الـ migrations بتاخد بصمة canonical مستقرّة', async () => {
  const dir = new URL('../db/migrations/', import.meta.url);
  const names = ['0028_tenant_tagline.sql', '0029_tenant_name_update.sql'];
  for (const name of names) {
    const sql = await readFile(new URL(name, dir), 'utf8');
    const a = canonicalChecksum(sql);
    const b = canonicalChecksum(sql.replace(/\n/g, '\r\n'));
    assert.equal(a, b, `${name}: CRLF لازم يدّي نفس البصمة`);
    assert.match(a, /^[0-9a-f]{64}$/, `${name}: بصمة hex صحيحة`);
  }
});
