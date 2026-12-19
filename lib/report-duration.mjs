// مدة الجاهزية: بنعرضها بالدقيقة مش بالثانية (زي ما طلب المالك).
// التحويل: ثوانٍ ÷ 60، بنقرب لعشر دقيقة واحدة.
// مثال: 125 ثانية = 2.1 دقيقة · 23 ثانية = 0.4 دقيقة · 43770 ثانية = 729.5 دقيقة.
// بترجع رقم (مش نص) عشان Excel يقدر يرتّب ويفلتر عليه عادي.
export function readyMinutes(seconds) {
  if (seconds == null || !Number.isFinite(Number(seconds))) return null;
  return Math.round((Number(seconds) / 60) * 10) / 10;
}
