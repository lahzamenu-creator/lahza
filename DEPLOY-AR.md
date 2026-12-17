# لحظة | الرفع على Vercel (دليل الإنتاج)

> ده الدليل الرسمي للرفع. اتبعه بالترتيب من غير ما تغيّر حاجة في إعدادات Vercel غير المذكورة.

---

## 0) قبل ما تبدأ — الأساس المطلوب

| الحاجة | ملاحظة |
|---|---|
| حساب GitHub | الريبو يكون **Private** (الكود proprietary) |
| مشروع Supabase جديد | region مطابق لـ Vercel (Frankfurt / `eu-central-1`) |
| مشروع Vercel جديد | مربوط بالريبو، **مش** بمشروع `lahza` القديم |
| Node.js | 24.x (حسب `engines` في `package.json`) |

---

## 1) الداتابيز (Supabase)

1. **Supabase → New project** → region: **Frankfurt (eu-central-1)** → DB password (احفظه).
2. **Connection string** → انسخ:
   - `ADMIN_DATABASE_URL`: Session pooler (5432) أو Direct، اليوزر `postgres`.
   - `APP_DATABASE_URL`: Transaction pooler (6543)، اليوزر `lahza_app.REF_PROJECT`.
   - `PLATFORM_DATABASE_URL`: نفس الرابط، اليوزر `lahza_platform.REF_PROJECT`.
   - كلهم لازم يكونوا `?sslmode=require` (الكود بيقبل `require` أو `verify-full` بس).
3. على جهازك: انسخ `.env.example` → `.env` واملا القيم.
4. طبّق الجداول:
   ```bash
   npm install
   npm run migrate
   ```
   لازم يطبع **25 migration** و `select count(*) from app.schema_migrations;` يطلع **25**.
5. **لازم تعمل ده بعد الـ migrations** (مش migration — صلاحيات أدوار):
   ```sql
   -- في SQL Editor على Supabase
   ALTER ROLE lahza_app         WITH LOGIN PASSWORD 'APP_ROLE_PASSWORD';
   ALTER ROLE lahza_platform    WITH LOGIN PASSWORD 'PLATFORM_ROLE_PASSWORD';
   ALTER ROLE lahza_onboarding  WITH LOGIN PASSWORD 'OWNER_ROLE_PASSWORD';
   ```
   (النسخة الجاهزة: `db/grants-roles.sql`)
   **من غير الخطوة دي** كل طلبات المطعم ترجع `permission denied for schema app`.

---

## 2) صور المنيو واللوجو (Supabase Storage)

1. **Storage → New bucket**: الاسم `lahza` (أو أي اسم، بعدين غيّر `SUPABASE_STORAGE_BUCKET`).
2. **Policies → New policy**: `SELECT` / bucket `lahza` / `public` → **Public read**.
3. **Project Settings → API**: انسخ `service_role` (secret) → `SUPABASE_SERVICE_ROLE_KEY`.
4. `SUPABASE_URL` = `https://REF_PROJECT.supabase.co`.

> من غير الخطوة دي: رفع الصور بيرجع `503 storage_not_configured` (مفيش صور بتتنقش في نظام ملفات Vercel).

---

## 3) مشروع Vercel (إعدادات مهمة)

**Add New → Project** → اختار الريبو →:

| الإعداد | القيمة | ليه |
|---|---|---|
| Framework Preset | **Other** | مفيش framework |
| Build Command | **فاضي** | مفيش script اسمه `build` في `package.json` — لو حطيت `npm run build` البناء هيفشل |
| Install Command | **فاضي** (auto) | |
| Output Directory | **public** | الصفحات الـ static |
| Root Directory | **فاضي** | |
| Node.js Version | **24.x** | حسب `engines` |
| Region | **Frankfurt (fra1)** | `vercel.json` فيه `regions: [fra1]` — أقرب لـ Supabase |

`vercel.json` بيعمل ده لوحده: `/` → `index.html`، `/admin` → `admin.html`، `/t/:token` → `t.html`، `/s/:slug` → `staff.html`، `/m/:slug` → `manager.html`، وكل `/api/*` → الدالة في `api/index.js`.

---

## 4) متغيرات البيئة على Vercel

حطّهم لـ **Production** (ولـ Preview لو عايز تجرّب):

**إلزامي:**
```
LAHZA_ENV=production
SESSION_SECRET=<32 بايت عشوائي جديد>
APP_DATABASE_URL=postgresql://lahza_app.REF:PASS@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require
PUBLIC_RATE_LIMIT_MODE=vercel-direct
PUBLIC_RATE_LIMIT_HMAC_KEY=<hex 64 حرف على الأقل>
SUPABASE_URL=https://REF.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service role key>
SUPABASE_STORAGE_BUCKET=lahza
```

**اختياري:**
```
PLATFORM_DATABASE_URL=...   # لو عايز لوحة المنصة /admin تشتغل على الإنتاج
PG_POOL_MAX=3

# لتسجيل المالك فقط، بعد إعداد واختبار Supabase Auth/OTP:
OWNER_ONBOARDING_ENABLED=true
OWNER_DATABASE_URL=postgresql://lahza_onboarding.REF:PASS@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require
LAHZA_AUTH_URL=https://REF.supabase.co
LAHZA_AUTH_PUBLIC_KEY=<anon-or-publishable-key>
# لاسترجاع كلمة مرور المدير داخل المطعم، وبعد اختبار التدفق:
OWNER_RECOVERY_ENABLED=true
```

**قبل تشغيل `OWNER_ONBOARDING_ENABLED=true`:**
1. في Supabase Auth فعّل Email provider و **Confirm email**؛ الصفحة تعتمد على كود تأكيد التسجيل، وترفض الإعداد الذي ينشئ جلسة مباشرة عند التسجيل.
2. في **Auth → Email Templates** اضبط قوالب **Confirm signup** و**Magic link / OTP** و**Reset password** لتعرض `{{ .Token }}` (OTP رقمي). قالب Magic link يُستخدم أيضًا عند إكمال حساب موثّق لم ينشئ مكانًا، وكذلك استرجاع كلمة المدير. القالب الذي يعرض رابط `{{ .ConfirmationURL }}` وحده لا يطابق حقول الكود في `/signup.html`. قوالب عربية جاهزة للنسخ في `SUPABASE-AUTH-TEMPLATES-AR.md`.
3. اختبر من بريد حقيقي في staging: تسجيل جديد، رفض كود خطأ/منتهي، إكمال حساب مسجّل بلا مكان، إنشاء مطعم واحد فقط، ثم «نسيت كلمة مرور الحساب» بكود استعادة وتسجيل دخول بالكلمة الجديدة. لا تفتح التسجيل للعملاء قبل نجاح الاختبار.
4. `OWNER_RECOVERY_ENABLED` يخص **استرجاع كلمة مرور المدير داخل المطعم** فقط؛ استرجاع كلمة مرور حساب Supabase منفصل ويظهر مع تشغيل onboarding. اختبر المسارين كلًا على حدة.
5. لو إعدادات مشروع Supabase لا تسمح بتخصيص القوالب عبر البريد المدمج، جهّز SMTP مخصصًا أو Send Email hook قبل الإطلاق. راجع [توثيق قوالب البريد في Supabase](https://supabase.com/docs/guides/auth/auth-email-templates).

**متتحطّش أبدًا على Vercel:** `ADMIN_DATABASE_URL` (معاه migrations و `create-admin` بس — على جهازك). `OWNER_DATABASE_URL` مختلف ومطلوب على Vercel فقط لو فعّلت تسجيل المالك.

> ⚠️ **الأهم:** `PUBLIC_RATE_LIMIT_MODE` + `PUBLIC_RATE_LIMIT_HMAC_KEY` مش اختياريين على Vercel.
> من غيرهم: `POST /api/s/<slug>/login` و `POST /api/t/<token>/join` بيرجعوا **503 `request_protection_unconfigured`**،
> يعني الكاشير/المدير مش هيقدروا يدخلوا والعميل مش هيقدر ينضم للترابيزة. منيو الـ GET بيشتغل عادي.

---

## 5) بعد النشر — اختبار القبول (10 دقايق)

| # | الخطوة | المتوقع |
|---|---|---|
| 1 | افتح `/` | صفحة اللاندنج + زرار "سجّل مطعمك" |
| 2 | افتح `/admin` ودخول بلوحة المنصة | يفتح (بيحتاج `PLATFORM_DATABASE_URL`؛ اللوحة لا تنشئ مطاعم) |
| 3 | سجّل/أنشئ مطعمًا عبر المسار المعتمد | تسجيل المالك (`/signup.html`) مقفول افتراضيًا؛ فعّله واختبره قبل استقبال أي عميل |
| 4 | افتح `/m/<slug>` ودخول بالمدير | بطلب تغيير الباسورد أول دخول |
| 5 | منيو: `/t/<token>` | المنيو بيشتغل + زر "ادخل الترابيزة" |
| 6 | ادخل الترابيزة بالكود | بيكمل (هنا بيظهر لو `PUBLIC_RATE_LIMIT_*` ناقصة) |
| 7 | اطلب صنف | الطلب يظهر عند الكاشير `/s/<slug>` |
| 8 | ادفع من الكاشير | الفاتورة + طرق الدفع حسب الإعدادات |
| 9 | المدير: قسم + صنف + **صورة** | الصورة بتترفع (Supabase Storage) وتظهر في `/t/<token>` |
| 10 | المدير: تبويب "الترابيزات و QR" | QR بيتولّد والطباعة شغالة |

---

## 6) ملاحظات مهمة

- **`/admin` vs `/m/<slug>`**: `/admin` = لوحة المنصة (أنت)، `/m/<slug>` = لوحة مدير المطعم.
- **العزل**: كل استعلام بينفّذ بـ `app.tenant_id` و RLS مفروض على كل الجداول. لو عدّلت المنيو من `/m` لازم تشوفه في `/t` فورًا (منيو العميل بيقرأ نفس الداتابيز).
- **الداتابيز**: من غير `APP_DATABASE_URL` كل حاجة 500. من غير صلاحيات الأدوار: `permission denied for schema app`.
- **TLS**: اتصالات Postgres البعيدة بتحمّل `prod-ca-2021.crt` تلقائيًا من جوه الكود؛ `vercel.json` بيضمّه في `includeFiles`. تقدر تحدد `PG_SSL_CA_FILE` لو عندك CA بديلة. روابط الداتابيز لازم `sslmode=require` أو `verify-full`.
- **Onboarding**: إنشاء المطاعم من `/admin` متوقف (endpoint قديم بيرجع 410). التسجيل الذاتي مقفول افتراضيًا؛ قبل أول عميل جهّز واختبر `/signup.html` مع `OWNER_ONBOARDING_ENABLED=true` و`OWNER_DATABASE_URL` وSupabase Auth/OTP، أو وفّر مسار provisioning معتمدًا آخر.
- **Backups**: Supabase بيشيل backup يومي على Pro. صدّر snapshot قبل أول عميل حقيقي.
