// أعمدة أصناف المنيو اللي مش موجودة على كل قواعد البيانات:
//   is_special               (migration 0031) — الصنف ده «إعلان»
//   original_price_piasters  (migration 0033) — السعر قبل الخصم
//   announcement_text        (migration 0033) — نص الإعلان الحر
//
// التطبيق في الإنتاج ممكن ينشر قبل ما الـ migration تتطبّق على الداتابيز،
// ولو العمود ناقص كان المنيو كله بيرجع 500. عشان كده بنتحقق من وجود العمود
// وبنجيبه بس لو موجود — المنيو بيفتح عادي والعمود بيرجع تاني أول ما الـ migration تتطبّق.
//
// نفس الفكرة في optional-column.mjs، بس هنا الأعمدة مرتبطة ببعضها (استعلام واحد
// بيحتاجهم كلهم) عشان كده بنجمعهم في استدعاء واحد.
import { hasColumn } from './optional-column.mjs';

// بنتحقق من الأعمدة دي بس — أي عمود تاني لازم يتضاف هنا صريح.
const COLUMNS = {
  special: ['menu_items', 'is_special'],
  original: ['menu_items', 'original_price_piasters'],
  announcement: ['menu_items', 'announcement_text'],
};

// أي الأعمدة موجودة فعليًا في الداتابيز دلوقتي.
export async function menuItemOptionalColumns(c) {
  const [special, original, announcement] = await Promise.all([
    hasColumn(c, COLUMNS.special[0], COLUMNS.special[1]),
    hasColumn(c, COLUMNS.original[0], COLUMNS.original[1]),
    hasColumn(c, COLUMNS.announcement[0], COLUMNS.announcement[1]),
  ]);
  return { special, original, announcement };
}

// قائمة الأعمدة لاستعلامات الأصناف.
// العمود الناقص بيجي بقيمة بديلة (NULL / false) عشان الشكل يفضل واحد
// والعميل ما يتكسّرش.
export function menuItemColumns(cols, { visible = false, sort = false } = {}) {
  const parts = ['id', 'category_id', 'name', 'name_en', 'description', 'price_piasters', 'image_path'];
  if (visible) parts.push('is_visible');
  parts.push('is_available', 'is_featured');
  parts.push(cols.special ? 'is_special' : 'false AS is_special');
  parts.push(cols.original ? 'original_price_piasters' : 'NULL::bigint AS original_price_piasters');
  parts.push(cols.announcement ? 'announcement_text' : 'NULL::text AS announcement_text');
  if (sort) parts.push('sort');
  return parts.join(', ');
}
