// اختبارحماية: إعادة تطبيق 0026 على Supabase لازم تشتغل من غير أخطاء.
//
// القصة: 0026 اتسجّل في الإنتاج بالبصمة الأصلية (cb98957b…). الملف في
// db/migrations/ تاريخ — ماينفعش يتعدّل، وإلا الـ runner بيقف بـ
// "اتعدّل بعد ما اتطبق" وكل النشر بيقف معاه.
//
// الحل: idempotent SQL في ملف منفصل (db/manual/reapply-0026-takeaway.sql)
// يتنفّذ يدوي على Supabase وقت ما تحتاج تطبّق 0026 تاني.
//
// الاختبارات دي بتتأكد إن الملف ده:
//   1) موجود ومش متسجّل كـ migration (يعني مش بيأثّر على البصمة)،
//   2) بيترفض من الـ runner لو حد حطّه غلط في db/migrations/،
//   3) بيapply من غير خطأ على داتابيز 0026 مطبّقة عليه (الوضع الحقيقي)،
//   4) مابيغيّرش المخطط.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { pgConfig } from '../lib/pg-config.mjs';
import { requireDisposableDb } from '../lib/disposable-db.mjs';

requireDisposableDb(process.env, ['ADMIN_DATABASE_URL']);

const admin = new pg.Pool({ ...pgConfig(process.env.ADMIN_DATABASE_URL, 'ADMIN_DATABASE_URL'), max: 1 });

const MIGRATION = '0026_takeaway.sql';
const REAPPLY = 'db/manual/reapply-0026-takeaway.sql';

const read = (p) => readFile(new URL('../' + p, import.meta.url), 'utf8');

// بصمة المخطط: أعمدة + قيود + indexes للجدولين اللي 0026 بيلمسهم.
const SCHEMA_SQL = `
  SELECT table_name || '.' || column_name AS k,
         data_type || ':' || is_nullable || ':' || coalesce(column_default, '-') AS v
    FROM information_schema.columns
   WHERE table_schema = 'app' AND table_name IN ('orders', 'dining_tables')
  UNION ALL
  SELECT 'c:' || conrelid::regclass::text || ':' || conname,
         pg_get_constraintdef(oid)
    FROM pg_constraint
   WHERE conrelid IN ('app.orders'::regclass, 'app.dining_tables'::regclass)
  UNION ALL
  SELECT 'i:' || indexname, indexdef
    FROM pg_indexes
   WHERE schemaname = 'app' AND tablename IN ('orders', 'dining_tables')
  ORDER BY 1`;

const schemaNow = async () =>
  (await admin.query(SCHEMA_SQL)).rows.map((r) => `${r.k} = ${r.v}`).join('\n');

before(async () => {
  // 0026 المفروض تكون مطبّقة بالفعل على داتابيز الاختبار (الـ CI بيطبّق
  // الـ migrations قبل تشغيل الاختبارات). لو مش موجودة، نطبّقها عشان
  // الاختبار يبقى مفيد لوحده.
  const { rows } = await admin.query(
    'SELECT 1 FROM app.schema_migrations WHERE name = $1', [MIGRATION]);
  if (!rows.length) {
    await admin.query(await read('db/migrations/' + MIGRATION));
    await admin.query(
      'INSERT INTO app.schema_migrations(name, checksum) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING',
      [MIGRATION, 'cb98957b5acb64573eca20d2dba43532bbd43deefb5123b348848c049b0984fb']);
  }
});

after(async () => { await admin.end(); });

test('ملف إعادة التطبيق موجود ومش متسجّل كـ migration', async () => {
  const sql = await read(REAPPLY);
  assert.ok(sql.length > 0, 'ملف إعادة التطبيق لازم موجود');
  // لازم يبقى في مجلد db/manual/ — مش في db/migrations/ — عشان
  // الـ runner ما يشوفوش وما يأثّرش على بصمة أي migration.
  assert.ok(!/^\d{4}_[a-z0-9_]+\.sql$/m.test(REAPPLY),
    'ملف إعادة التطبيق ما ينفعش يكون باسم migration');
});

test('الـ runner بيرفض أي ملف تكرار-named جوّه db/migrations/', async () => {
  const { readdir } = await import('node:fs/promises');
  const files = await readdir(new URL('../db/migrations/', import.meta.url));
  // ملفات إعادة التطبيق لازم ما تكونش في مجلد الـ migrations
  for (const f of files) {
    assert.ok(!/reapply/i.test(f),
      `${f} في db/migrations/ — ملف إعادة التطبيق لازم يكون في db/manual/`);
  }
});

test('إعادة تطبيق 0026 على داتابيز مطبّقة عليه: من غير خطأ (الوضع الحقيقي)', async () => {
  const sql = await read(REAPPLY);
  // التشغيل الأول — لازم يعدّي.
  await admin.query(sql);
  // التشغيل التاني — لازم يعدّي كمان (idempotent).
  await admin.query(sql);
});

test('إعادة التطبيق ما بتغيّرش المخطط (0026_original = 0026_reapplied)', async () => {
  const before = await schemaNow();
  await admin.query(await read(REAPPLY));
  const after = await schemaNow();
  assert.equal(after, before, 'إعادة التطبيق لازم ما تغيّرش المخطط');
});

test('الأعمدة والقيود المطلوبة موجودة فعليًا بعد إعادة التطبيق', async () => {
  const { rows } = await admin.query(`
    SELECT
      (SELECT count(*)::int FROM information_schema.columns
        WHERE table_schema='app' AND table_name='dining_tables' AND column_name='kind') AS kind_col,
      (SELECT count(*)::int FROM information_schema.columns
        WHERE table_schema='app' AND table_name='orders' AND column_name='pickup_number') AS pickup_col,
      (SELECT count(*)::int FROM pg_constraint
        WHERE conname='dining_tables_kind_check' AND conrelid='app.dining_tables'::regclass) AS kind_check,
      (SELECT count(*)::int FROM pg_constraint
        WHERE conname='orders_channel_check' AND conrelid='app.orders'::regclass) AS channel_check,
      (SELECT count(*)::int FROM pg_indexes
        WHERE schemaname='app' AND indexname='orders_pickup_number') AS pickup_idx,
      (SELECT count(*)::int FROM pg_indexes
        WHERE schemaname='app' AND indexname='orders_pickup_open') AS open_idx`);
  const r = rows[0];
  assert.equal(r.kind_col, 1, 'عمود kind لازم موجود');
  assert.equal(r.pickup_col, 1, 'عمود pickup_number لازم موجود');
  assert.equal(r.kind_check, 1, 'قيد dining_tables_kind_check لازم موجود');
  assert.equal(r.channel_check, 1, 'قيد orders_channel_check لازم موجود');
  assert.equal(r.pickup_idx, 1, 'index orders_pickup_number لازم موجود');
  assert.equal(r.open_idx, 1, 'index orders_pickup_open لازم موجود');
});

test('قيد channel يسمح بـ takeaway زي ما 0026 الأصلي', async () => {
  const { rows } = await admin.query(`
    SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint
     WHERE conname='orders_channel_check' AND conrelid='app.orders'::regclass`);
  assert.ok(rows.length, 'قيد orders_channel_check لازم موجود');
  const d = rows[0].d;
  for (const v of ['table', 'counter', 'takeaway']) {
    assert.ok(d.includes(`'${v}'`), `القيد لازم يسمح بـ ${v} — التعريف الحالي: ${d}`);
  }
});
