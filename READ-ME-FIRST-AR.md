# لحظة | اقرأ ده الأول

> النسخة دي بتحدّث الملف بعد المراجعة الكاملة (١٤ ديسمبر ٢٠٢٦). النص القديم محفوظ في تاريخ Git عند commit `8a4d176`.

## المشروع في سطرين
منيو وطلبات من الترابيزة (QR / NFC) لمطعم، multi-tenant على Supabase + Vercel.
العميل بيشوف المنيو من `/t/<token>`، والكاشير من `/s/<slug>`، ومدير المطعم من `/m/<slug>`، وأنت (صاحب المنصة) من `/admin`.

## ابدأ منين؟
| عايز إيه؟| افتح |
|---|---|
| **أنفّذ النشر خطوة بخطوة من دلوقتي** (ارفع الـ ZIP → push → CI → migrations → نشر → قبول) | **[RUNBOOK-AR.md](RUNBOOK-AR.md)** ⭐ |
| أرفع على الإنتاج (Supabase + Vercel) خطوة بخطوة | **[DEPLOY-AR.md](DEPLOY-AR.md)** |
| تقرير التحقق من مشروع Vercel الإنتاجي (`lahza-three`) | **[VERCEL-TARGET-AR.md](VERCEL-TARGET-AR.md)** |
| آخر فحص قبل ما تستقبل أول عميل | **[PROD-CHECKLIST-AR.md](PROD-CHECKLIST-AR.md)** |
| الـ endpoints وشكل الطلبات | **[API-AR.md](API-AR.md)** |
| الداتابيز والأدوار والاختبارات محليًا | **[SETUP-AR.md](SETUP-AR.md)** + `scripts/verify-local.sh` |
| حالة المشروع الحالية | **[HANDOFF-AR.md](HANDOFF-AR.md)** |

## أهم ٣ حاجات لازم تعملها قبل أول عميل حقيقي
1. **الريبو Private** + الفرع الافتراضي `main` (الكود proprietary).
2. **متغيرات البيئة على Vercel كاملة** — الأهم `PUBLIC_RATE_LIMIT_MODE=vercel-direct` + `PUBLIC_RATE_LIMIT_HMAC_KEY`، من غيرهم الدخول والطلب بيرجعوا 503.
3. **صلاحيات الأدوار على الداتابيز الجديدة** (`db/grants-roles.sql`) — من غيرها كل طلبات المطعم ترجع `permission denied for schema app`.

## أرقام سريعة
- **26** migration (`db/migrations/0001..0026`)
- **207** اختبار (`npm test` — 198 + 9 متخطّيين بيشتغلوا بـ `LAHZA_OWNER_LOCAL_TEST=1`)
- **6** صفحات: `/` · `/signup.html` · `/admin` · `/m/:slug` · `/s/:slug` · `/t/:token`
- **مفيش** أسرار في الريبو. القالب: `.env.example`.

## ممنوع (مقصود)
- متحطّش `.env` أو مفاتيح Supabase/Brevo في الريبو ولا في الشات.
- متحطّش `ADMIN_DATABASE_URL` على Vercel (معاه migrations و `create-admin` بس).
- متحطّش داتابيز حقيقية في الاختبارات —_tests محتاجة `lahza_disposable_test` محلية_.
- متعدّلش ملف migration اتطبق — اعمل migration جديد.
- متعملش merge لفرع غير اللي متأكد منه، ومن غير نسخة احتياطية.
