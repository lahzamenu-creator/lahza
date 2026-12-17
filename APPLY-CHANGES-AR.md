# تطبيق تحديثات لحظة

هذا الأرشيف يحتوي الملفات المعدلة والجديدة فقط، مع الحفاظ على مساراتها من جذر المستودع.

## طريقة التركيب
1. تأكد أن نسختك من المستودع هي الفرع `mo-lahza` وبالأساس الحالي الذي راجعناه.
2. فك ضغط الأرشيف داخل مجلد المستودع نفسه، ووافق على استبدال الملفات ذات الأسماء المطابقة. لا تفكّه داخل مجلد فرعي جديد.
3. راجع `git status` قبل رفع التغييرات. لا ترفع `.env` أو أي أسرار؛ الأرشيف لا يحتويها.
4. متغيرا `OWNER_ONBOARDING_ENABLED` و`OWNER_RECOVERY_ENABLED` يظلان `false` حتى إعداد Supabase/قاعدة البيانات واختبار القبول.

## المحتويات
- `.env.example`
- `API-AR.md`
- `DEPLOY-AR.md`
- `HANDOFF-AR.md`
- `PROD-CHECKLIST-AR.md`
- `READ-ME-FIRST-AR.md`
- `SUPABASE-AUTH-TEMPLATES-AR.md`
- `lib/owner-auth.mjs`
- `lib/owner-db-config.mjs`
- `lib/pg-ca.mjs`
- `lib/pg-config.mjs`
- `public/signup.html`
- `tests/owner-auth.test.mjs`
- `tests/owner-db-config.test.mjs`
- `tests/owner-runtime.test.mjs`
- `tests/owner-signup-ui.test.mjs`
- `tests/pg-tls-hardening.test.mjs`

## تنبيه الاختبارات
أُضيفت/عُدّلت بعض اختبارات الواجهة في هذا الأرشيف، لكنها لم تُشغّل بعد آخر التغييرات بناءً على طلب المستخدم. شغّل مجموعة الاختبارات الكاملة عند اكتمال الشغل الأساسي.
