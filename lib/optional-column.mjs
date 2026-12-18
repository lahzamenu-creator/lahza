// أعمدة اختيارية بتتبعت مع migration معيّن.
//
// أهم مثال: app.menu_categories.image_path (migration 0030 — صورة القسم).
// التطبيق في الإنتاج ممكن يتنشر قبل ما الـ migration يتطبّق على الداتابيز،
// ولو العمود ناقص كان المنيو كله بيرجع 500 (وكل صفحة المنيو بتتقفل).
// الحل هنا: بنتحقق من وجود العمود وبنخزّن النتيجة، ولو مش موجود
// بنكمّل من غيره — المنيو بيفتح عادي، والعمود بيرجع تاني أول ما الـ migration يتطبّق.
//
// بنتحقق قبل الاستعلام (مش بعده) لأن أي error جوه الـ transaction بسمّمه:
// مفيش إعادة محاولة جوه نفس الـ transaction من غير savepoint.
const cache = new Map();

// بعد قد إيه بنرجع نتحقق تاني؟Instance س|long-lived ممكن يكون اتعمل قبل الـ migration.
const TTL_MS = Number(process.env.OPTIONAL_COLUMN_TTL_MS || 5 * 60 * 1000);

export async function hasColumn(c, table, column) {
  const key = `${table}.${column}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.ok;
  let ok = true;
  try {
    const r = await c.query(
      'SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND column_name = $3',
      ['app', table, column]
    );
    ok = r.rowCount > 0;
  } catch {
    ok = true; // ما قدرناش نتحقق — نفترض إن العمود موجود ونسيب الخطأ يظهر زي ما كان
  }
  cache.set(key, { ok, at: Date.now() });
  if (!ok) console.error(`[lahza] app.${table}.${column} مش موجود في الداتابيز — لازم يتطبّق migration بتاعه (التطبيق هيكمّل من غيره)`);
  return ok;
}

// استعلام بعمود اختياري: بنختار النسخة اللي فيها العمود لو موجود، والنسخة من غيره لو لأ.
export async function selectOptional(c, table, column, { with: sqlWith, without: sqlWithout }) {
  const ok = await hasColumn(c, table, column);
  return (await c.query(ok ? sqlWith : sqlWithout)).rows;
}

// للاختبارات: نمسح الكاش ونرجّعه للحالة الأولى.
export function resetOptionalColumns() {
  cache.clear();
}
