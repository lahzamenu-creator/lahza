# لحظة | قائمة الفحص قبل الإنتاج (Production Checklist)

> عدّي البند ببنوده بالترتيب. لو حاجة مش مظبوطة، متاخدش أول عميل حقيقي لحدي تتظبط.

---

## ١) الريبو والكود
- [ ] الريبو **Private**.
- [ ] الفرع الافتراضي `main` (مش `mo-lahza`).
- [ ] آخر commit على `main` = النسخة اللي اتجرّبت.
- [ ] `.env` مش متفعّل في الريبو (`.gitignore` بيستبعده).
- [ ] مفيش أي secret في الكود أو التوثيق (`git log -p | grep -i "secret\|password"` راجعه).
- [ ] `npm run migrate` شغّال على الداتابيز الجديدة وبيطبع 25.
- [ ] `npm test` بيعدّي (200) على داتابيز محلية.

## ٢) الداتابيز (Supabase)
- [ ] مشروع **جديد** (مش staging) — region مطابق لـ Vercel (Frankfurt).
- [ ] الباسورد محفوظ في مكان آمن (password manager) ومش في الشات.
- [ ] `ADMIN_DATABASE_URL` (postgres) — على جهازك بس.
- [ ] `APP_DATABASE_URL` (lahza_app) — على جهازك + Vercel.
- [ ] `PLATFORM_DATABASE_URL` (lahza_platform) — على جهازك + Vercel (لو عايز `/admin`).
- [ ] كل الروابط فيها `?sslmode=require`.
- [ ] `ALTER ROLE lahza_app / lahza_platform / lahza_onboarding WITH LOGIN PASSWORD '...'` اتعمل (بعد الـ migrations).
- [ ] `select count(*) from app.schema_migrations;` = **25**.
- [ ] `REVOKE ALL ON SCHEMA app FROM PUBLIC;` متأكد إنه متنفّذ (مigrations بتعمله).
- [ ] RLS مفعّل: `select count(*) from pg_tables where schemaname='app' and rowsecurity;` > 0.
- [ ] **Snapshot/backup** متظبطة (Supabase Pro daily backup) + صدّرت نسخة قبل أول عميل.

## ٣) SSL / TLS
- [ ] روابط الداتابيز `sslmode=require` (الكود بيقبل `require` أو `verify-full` بس).
- [ ] `prod-ca-2021.crt` موجود في الريبو و`vercel.json` فيه `includeFiles` (الكود بيحمّله تلقائيًا للاتصالات البعيدة).
- [ ] لو بتستخدم CA بديلة، `PG_SSL_CA_FILE` بيشاور للمسار المتاح داخل function؛ وإلا اتركه غير مضبوط لاستخدام شهادة Supabase المضمّنة.
- [ ] رابط الموقع على `https` (Vercel بيدي SSL تلقائي) + `X-Frame-Options: DENY` موجود في `vercel.json`.
- [ ] اتأكدت إن `www`/الدومين لو موجود بيروح على `https` (redirect من `http`).

## ٤) Vercel
- [ ] مشروع **جديد** (مش `lahza` القديم اللي مربوط بريبو تاني).
- [ ] Framework: **Other** · Build Command: **فاضي** · Output: **public** · Node: **24.x** · Region: **fra1**.
- [ ] متغيّرات Production كاملة:
  - [ ] `LAHZA_ENV=production`
  - [ ] `SESSION_SECRET` (جديد 32 بايت)
  - [ ] `APP_DATABASE_URL`
  - [ ] `PLATFORM_DATABASE_URL` (اختياري)
  - [ ] `PUBLIC_RATE_LIMIT_MODE=vercel-direct` ⚠️
  - [ ] `PUBLIC_RATE_LIMIT_HMAC_KEY` (hex 64+) ⚠️
  - [ ] `SUPABASE_URL` · `SUPABASE_SERVICE_ROLE_KEY` · `SUPABASE_STORAGE_BUCKET` ⚠️
  - [ ] لو هتستخدم تسجيل المالك: `OWNER_ONBOARDING_ENABLED=true` · `OWNER_DATABASE_URL` · `LAHZA_AUTH_URL` · `LAHZA_AUTH_PUBLIC_KEY`؛ فعّل Confirm email واجعل قوالب Confirm signup وMagic link/OTP وReset password ترسل `{{ .Token }}` كـ OTP.
  - [ ] اختبر تسجيلًا من بريد فعلي ثم استعادة كلمة مرور حساب المالك بكود OTP وتسجيل الدخول بالكلمة الجديدة قبل استقبال العملاء.
  - [ ] لو هتستخدم استرجاع كلمة المدير داخل المطعم: بالإضافة للسابق `OWNER_RECOVERY_ENABLED=true` واختبار مسار الاستعادة والبريد (ميزة منفصلة عن كلمة مرور حساب المالك).
- [ ] `ADMIN_DATABASE_URL` **مش** موجود على Vercel.
- [ ] الـ deployment status = READY، والـ logs مفيشأخطاء.

## ٥) Supabase Storage (الصور)
- [ ] Bucket موجود (`lahza`) + policy قراءة **public** (SELECT for public).
- [ ] `SUPABASE_SERVICE_ROLE_KEY` من Project Settings → API (secret، مش anon).
- [ ] رفع صورة جرّبته فعليًا وشفتها في منيو العميل (من غير الباكت public هتشوف 400/404).

## ٦) جرّب المطعم كامل (10 دقايق)
- [ ] `/` بيفتح + زرار "سجّل مطعمك".
- [ ] `/admin` بيفتح وبتعمل login؛ اللوحة تعرض العملاء لكنها **لا تنشئ مطاعم**.
- [ ] اختبر مسار إنشاء المطعم المعتمد: تسجيل المالك في `/signup.html` بعد تفعيل وإعداد Supabase Auth/OTP، أو مسار provisioning موثق آخر. من غير مسار ناجح لا تستقبل عميلًا حقيقيًا.
- [ ] `/m/<slug>` → أول دخول بيطلب تغيير الباسورد → بعد التغيير بيفتح.
- [ ] `/s/<slug>` → دخول الكاشير بالـ PIN.
- [ ] `/t/<token>` → المنيو بيظهر + "ادخل الترابيزة" شغال (ده اختبار `PUBLIC_RATE_LIMIT_*`).
- [ ] طلب من العميل → ظهر عند الكاشير → تغيير الحالة → الدفع → الفاتورة.
- [ ] المدير: قسم + صنف + سعر + **صورة** + إضافات + QR ترابيزة.
- [ ] `/admin` بيشوف العميل الجديد وبياناته صح.

## ٧) تشغيل أول مطعم حقيقي
- [ ] صاحب المطعم عمل حساب (إيميل + رقم) وبعت له رابط الدخول.
- [ ] المدير غيّر الباسورد فعليًا وفعّل `pay_first` أو "ادفع بعد الأكل" حسب اتفاقه.
- [ ] **وسائل الدفع** (`pay_cash` / `pay_card` / `pay_wallet`) متظبطة على اللي بيقبله — الكاشير بيشوف بس اللي مفعّل.
- [ ] `business_type` صح (cafe / restaurant).
- [ ] `takeaway_enabled` / `delivery_enabled` على حسب المتاح (التوصيل لسه مفيش فلو — متوعدش حد بيه).
- [ ] ولاء: `loyalty_enabled` + `loyalty_visits` على حسب الاتفاق.
- [ ] **جرّب طلب حقيقي واحد بالفلوس** (10 جنيه) من غير ما تقفل التطبيق.
- [ ] طريقة طلب الدعم (واتساب/تليفون) متفق عليها، ومعاها وقت الرد.

## ٨) بعد التشغيل
- [ ] نسخة احتياطية قبل أول تعديل كبير على المنيو.
- [ ] فحص أسبوعي: `/admin` + لوجات Vercel + الـ errors.
- [ ] خطة استرجاع: لو الداتابيز وقعت → restore من Supabase + `npm run migrate` (idempotent).
- [ ] لو الداتابيز اتمسحت تمامًا → `npm run migrate` بيعيد بناء الجداول، بس **البيانات هتروح** (عشان كده الـ backup مهم).
