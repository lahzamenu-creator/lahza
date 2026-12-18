// إعادة تسجيل checksum لـ migration اتطبّق فعلاً.
//
// ليه ده محتاج؟ الـ checksum بيتحسب على محتوى الملف. لو الملف اتغيّر بعد ما
// اتطبّق (تعديل يدوي، أو اختلاف سطور CRLF بين Windows و Linux) الـ run بيقف
// بـ "اتعدّل بعد ما اتطبق" — مع إن قاعدة البيانات سليمة.
//
// الأداة دي بتعيد تسجيل البصمة بس (من غير ما تلمس الداتابيز غير سجل واحد في
// app.schema_migrations). استخدمها بس لما تكون متأكد إن الـ migration اتطبّق
// فعلاً على الداتابيز دي.
//
//   node --env-file-if-exists=.env scripts/migrate-repair-checksum.mjs 0026_takeaway.sql
//
// اختياري: --dry-run بيطبع بس من غير تعديل.
import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { pgConfig } from '../lib/pg-config.mjs';
import { canonicalChecksum } from '../lib/migration-checksum.mjs';

const dir = new URL('../db/migrations/', import.meta.url);
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const names = args.filter((a) => !a.startsWith('--'));
if (!names.length) {
  console.error('الاستخدام: node scripts/migrate-repair-checksum.mjs <0026_takeaway.sql> [--dry-run]');
  process.exit(1);
}

const client = new pg.Client(pgConfig(process.env.ADMIN_DATABASE_URL, 'ADMIN_DATABASE_URL'));
await client.connect();
try {
  await client.query(`CREATE SCHEMA IF NOT EXISTS app;
    CREATE TABLE IF NOT EXISTS app.schema_migrations (
      name text PRIMARY KEY,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    );`);
  for (const name of names) {
    const sql = await readFile(new URL(name, dir), 'utf8');
    const sum = canonicalChecksum(sql);
    const { rows } = await client.query('SELECT checksum, applied_at FROM app.schema_migrations WHERE name = $1', [name]);
    if (!rows.length) {
      console.error(`✗ ${name} مش متسجّل في app.schema_migrations — مش هينفع نصلّحه (هيتطبّق عادي في الـ run الجاي).`);
      continue;
    }
    const old = rows[0].checksum;
    if (old === sum) {
      console.log(`✓ ${name} — البصمة مطابقة أصلاً (${sum.slice(0, 12)}…). مفيش حاجة تعمل.`);
      continue;
    }
    console.log(`  ${name}`);
    console.log(`    مسجّل في الداتابيز : ${old}`);
    console.log(`    الملف على القرص    : ${sum}`);
    if (dryRun) {
      console.log('    ( dry-run: مفيش تعديل )');
      continue;
    }
    await client.query('UPDATE app.schema_migrations SET checksum = $2 WHERE name = $1', [name, sum]);
    console.log(`✓ ${name} — اتسجّلت البصمة من جديد: ${old.slice(0, 12)}… ← ${sum.slice(0, 12)}…`);
  }
} finally {
  await client.end();
}
