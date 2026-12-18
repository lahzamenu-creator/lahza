// checksum لملفات الـ migrations — مستقل عن نظام التشغيل.
//
// ليه؟ الـ checksum بيتحسب على بايتات الملف. Git على Windows بيحوّل السطور
// لـ CRLF وقت الـ checkout (autocrlf)، فبيبقى نفس الملف بنفس المحتوى بالظبط
// بس بـ hash مختلف. النتيجة: الـ migration بتظهر "اتعدّلت بعد ما اتطبّقت"
// والـ run بيقف — مع إن قاعدة البيانات سليمة تمامًا.
//
// الحل: نحسب الـ hash على محتوى مُطبّع (LF)، وقبل ما نقارن نحسب كل
// الأشكال الممكنة (LF / الخام / CRLF) عشان نقبل أي سجل قديم اتسجّل بأي شكل.
// السجلات الجديدة دايمًا بنتسجّل بالشكل المُطبّع عشان يبقى واحد لكل المنصات.
import { createHash } from 'node:crypto';

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

// الشكل القياسي: كل السطور LF.
export function canonicalMigrationSql(sql) {
  return String(sql).replace(/\r\n/g, '\n');
}

// الـ hash اللي بنخزّنه في app.schema_migrations (شكل واحد لكل المنصات).
export function canonicalChecksum(sql) {
  return sha256(canonicalMigrationSql(sql));
}

// كل الأشكال المحتملة للـ hash لنفس المحتوى: عشان السجلات القديمة
// (اللي اتسجّلت من نسخة CRLF على Windows) تفضل مقبولة.
export function checksumVariants(sql) {
  const lf = canonicalMigrationSql(sql);
  const crlf = lf.replace(/\n/g, '\r\n');
  return new Set([sha256(lf), sha256(String(sql)), sha256(crlf)]);
}

// هل السجل المسجّل في الداتابيز يطابق الملف الحالي؟
export function checksumMatches(recorded, sql) {
  if (!recorded) return false;
  return checksumVariants(sql).has(recorded);
}
