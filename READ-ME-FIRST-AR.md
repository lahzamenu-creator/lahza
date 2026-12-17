# لحظة | اقرأ ده الأول

> آخر تحديث للمراجعة: ١٧ ديسمبر ٢٠٢٦. راجع `HANDOFF-AR.md` لحالة التشغيل ومسار تسجيل المطاعم.

## المشروع في سطرين
منيو وطلبات من الترابيزة (QR / NFC) لمطعم، multi-tenant على Supabase + Vercel.
العميل بيشوف المنيو من `/t/<token>`، والكاشير من `/s/<slug>`، ومدير المطعم من `/m/<slug>`، وأنت (صاحب المنصة) من `/admin`.

## ابدأ منين؟
| عايز إيه؟| افتح |
|---|---|
| أرفع على الإنتاج (Supabase + Vercel) خطوة بخطوة | **[DEPLOY-AR.md](DEPLOY-AR.md)** |
| آخر فحص قبل ما تستقبل أول عميل | **[PROD-CHECKLIST-AR.md](PROD-CHECKLIST-AR.md)** |
| الـ endpoints وشكل الطلبات | **[API-AR.md](API-AR.md)** |
| قوالب OTP العربية لـ Supabase Auth | **[SUPABASE-AUTH-TEMPLATES-AR.md](SUPABASE-AUTH-TEMPLATES-AR.md)** |
| الداتابيز والأدوار والاختبارات محليًا | **[SETUP-AR.md](SETUP-AR.md)** + `scripts/verify-local.sh` |
| حالة المشروع الحالية | **[HANDOFF-AR.md](HANDOFF-AR.md)** |

## حاجات لازم تتأكد منها قبل أول عميل حقيقي
1. **خصوصية الريبو والفرع**: الكود proprietary؛ اجعل الريبو Private، وراجع الفرع الافتراضي المعتمد بدل افتراض وجود `main`.
2. **متغيرات البيئة على Vercel كاملة** — الأهم `PUBLIC_RATE_LIMIT_MODE=vercel-direct` + `PUBLIC_RATE_LIMIT_HMAC_KEY`، من غيرهم الدخول والطلب بيرجعوا 503.
3. **صلاحيات الأدوار على الداتابيز الجديدة** (`db/grants-roles.sql`) — من غيرها كل طلبات المطعم ترجع `permission denied for schema app`.
4. **مسار إنشاء المطعم**: لوحة `/admin` لا تنشئ مطاعم، والتسجيل الذاتي مقفول افتراضيًا؛ فعّل واختبر مسارًا معتمدًا قبل استقبال عميل.

## أرقام سريعة
- **25** migration (`db/migrations/0001..0025`)
- **200** اختبار على CI: `npm test` يشغّل المجموعة الأساسية (191، ويعرض 9 اختبارات DB للتسجيل كـ skipped)؛ وCI يشغّل اختبارات التسجيل التسعة في خطوة منفصلة بـ `LAHZA_OWNER_LOCAL_TEST=1`.
- **6** صفحات: `/` · `/signup.html` · `/admin` · `/m/:slug` · `/s/:slug` · `/t/:token`
- `.env.example` قالب placeholders فقط؛ لا تضف إليه أو إلى الكود أي مفاتيح أو أسرار حقيقية.

## ممنوع (مقصود)
- متحطّش `.env` أو مفاتيح Supabase/Brevo في الريبو ولا في الشات.
- متحطّش `ADMIN_DATABASE_URL` على Vercel (معاه migrations و `create-admin` بس).
- متحطّش داتابيز حقيقية في الاختبارات —_tests محتاجة `lahza_disposable_test` محلية_.
- متعدّلش ملف migration اتطبق — اعمل migration جديد.
- متعملش merge لفرع غير اللي متأكد منه، ومن غير نسخة احتياطية.
