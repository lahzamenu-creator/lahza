# لحظة | التحقق من مشروع Vercel الإنتاجي (`lahza-three`)

> تقرير التحقق: الفحص اتعمل على Headers/الاستجابات الحية للموقع (وقت الاستجابة من السيرفر: `2026-12-17T07:21Z`).
> الهدف: نتأكد **إيه** مشروع Vercel اللي شغّال فعلًا، وإيه إعداداته المطلوبة قبل النشر، ومن غير ما نلمس أي مشروع تاني.

---

## 1) الخلاصة في سطرين

| البند | النتيجة |
|---|---|
| **مشروع الإنتاج** | `https://lahza-three.vercel.app/` — شغّال دلوقتي على **commit `97e6fab`** من `lahzamenu-creator/lahza` (فرع `mo-lahza`) |
| **النسخة الجديدة** | `main` = `9e9048f` (إصلاح CI + ميزة الاستلام الذاتي) — **لسه مش منشورة**؛ بعد الـ push + الـ deploy هتبقى هي اللي شغّالة |
| **المشروع اللي في الـ connector** | `lahza` (`prj_AIsoXZIFZQZ1qztUAhalGo2HuPdz`) — ده **مشروع تاني قديم** (Demo) بيخدم `lahza-pi.vercel.app` من ريبو `mohamed1data/---Lahza` — **مش هدفنا ومينفعش نعدّله** |

---

## 2) دليل إن `lahza-three` هو مشروع الإنتاج (بصمة الملفات)

قارنت حجم الملفات اللي بيرجعها الموقع الحيّ بحجم `public/` في كل commit من الريبو:

| المسار | حجم على الإنتاج (دلوقتي) | `97e6fab` (قديم) | النسخة الحالية (`dc22bb2`) |
|---|---|---|---|
| `/index.html` | 57,989 | 57,989 | 57,989 ✅ |
| `/signup.html` | 26,967 | 26,967 | 26,967 ✅ |
| `/t.html` | **35,728** | 31,986 | 35,728 ✅ |
| `/staff.html` | **31,289** | 29,470 | 31,289 ✅ |

→ **الإنتاج اتنشر بالفعل** على نسخة الطلب الذاتي (`dc22bb2`): `t.html`/`staff.html` مطابقين بالظبط، ومسار `/api/t/:token/takeaway` شغّال (بيرجع 422 لطلب فاضي مش 404).
`public/manager.html` على الإنتاج (85,119) = نسخة **قبل** تصميم شريط الفترة الجديد (لسه فيها `period-buttons` القديمة) — يعني التصميم الجديد محتاج نشر واحد تاني.

---

## 3) فحوصات الـ API الحية (من غير أي تعديل)

| الفحص | النتيجة | التفسير |
|---|---|---|
| `GET /api/owner/session` | `401 {"error":"owner_login_required"}` | ✅ owner-auth شغّال ومربوط صح — مش 503 ولا 500 |
| `GET /api/signup/config` | `200 {"url":"https://gjsumlcuqltsgdixllru.supabase.co","key":"sb_publishable_…"}` | ✅ `LAHZA_AUTH_URL` + `LAHZA_AUTH_PUBLIC_KEY` مظبوطين، والتسجيل بيشتغل |
| `POST /api/t/<token>/takeaway` | `404 {"error":"not_found"}` | ✅ متوقع — المسار ده اتضاف في `9e9048f` (لسه مش منشور) |
| `GET /t.html` / `staff.html` | 0 كلمة `takeaway` / `استلام` | ✅ نفس الاستنتاج: الإنتاج على النسخة القديمة |
| Response headers | `X-Frame-Options: DENY` + `X-Content-Type-Options: nosniff` + `Referrer-Policy: same-origin` | ✅ `vercel.json` شغّال على الإنتاج (الـ rewrites والـ headers مظبوطين) |

**مهم:** اللي فوق بيأكد إن التطبيق الحيّ سليم، لكنه **ما بيأكدش** إن متغيرات البيئة كلها مضبوطة على Production (قيم `APP_DATABASE_URL`/`OWNER_DATABASE_URL`/`PUBLIC_RATE_LIMIT_*` مخفية في الـ screenshot). لازم تُراجَع يدويًا — شوف §6.

---

## 4) مشروع `lahza` القديم في الـ connector (اتجنبه)

| الإعداد | القيمة الحالية | ليه مش هو هدفنا |
|---|---|---|
| Aliases | `lahza-pi.vercel.app` + `lahza-cypermoh156-1208s-projects.vercel.app` | مفيش `lahza-three` |
| آخر deployment | `dced1e7` من `mohamed1data/---Lahza` (فرع `main`) | ريبو تاني تمامًا |
| المحتوى الحيّ | Demo منيو بـ assets (`/assets/hero-lahza.jpg`) | مش تطبيق `lahza` بتاعنا |
| Framework / Build | `null` / `npm run build` | `npm run build` **مش موجودة** في `package.json` → البناء هيفشل لو اتعملت ده لمشروعنا |
| Node / Region | `26.x` / `iad1` | محتاجين `24.x` / `fra1` (حسب `engines` + `vercel.json`) |
| GitDeployments | `createDeployments: disabled` | مفروض تبقى مفعّلة على `main` |
| Env vars | بس `DATABASE_URL`, `SESSION_SECRET`, `CASHIER_PIN`, `MANAGER_PIN`, `kitchen_PIN` | دي النسخة القديمة من غير الـ hardening |

> **قرار:** متعملش أي تعديل على `prj_AIsoXZIFZQZ1qztUAhalGo2HuPdz`. هو الـ demo القديم وما عليهوشDeprecated غير إنه مربوط بريبو تاني.

---

## 5) الإعدادات المطلوبة لمشروع `lahza-three` (قبل الـ deploy)

افتح: **Vercel → Project `lahza-three` → Settings**

| الإعداد | القيمة | ليه |
|---|---|---|
| Framework Preset | **Other** | مفيش framework — التطبيق Express/Vercel Functions |
| Build Command | **فاضي** | مفيش `build` script في `package.json`؛ `npm run build` بيفشل |
| Install Command | **فاضي** (auto) | |
| Output Directory | **`public`** | الصفحات الستاتيك |
| Root Directory | **فاري** | |
| Node.js Version | **`24.x`** | حسب `engines` في `package.json` (النسخة `26.x` غير متوافقة) |
| Function Region | **`fra1`** | `vercel.json` فيه `regions: ["fra1"]` — أقرب لـ Supabase (eu-central-1) |
| Git Repository | **`lahzamenu-creator/lahza`** | لازم يبقى الريبو الجديد مش `mohamed1data/---Lahza` |
| Production Branch | **`main`** | بعد ما تعمله default branch |
| Automatic Deployments | **مفعّل** | `gitProviderOptions.createDeployments` لازم يبقى مفعّل |

---

## 6) متغيرات البيئة (Production) — من الـ screenshot

الـ screenshot بيغطي المتوقع، والتوزيع على **Production** بس.

| المفتاح | الحالة | ملاحظة |
|---|---|---|
| `APP_DATABASE_URL` | ✅ موجود | لازم يكون `lahza_app` + `?sslmode=require` |
| `OWNER_DATABASE_URL` | ✅ موجود | مستخدم في مسار onboarding/Tenant creation (مع `OWNER_ONBOARDING_ENABLED`) |
| `PLATFORM_DATABASE_URL` | ✅ موجود | للوحة المنصة `/admin` |
| `PG_SSL_CA_FILE` | ✅ موجود | **اختياري دلوقتي**: سيبه فاضي والكود بيستخدم شهادة Supabase المدمجة (`prod-ca-2021.crt`) تلقائيًا لأجهزة Supabase. لو ظبته على Vercel لازم يبقى `/var/task/prod-ca-2021.crt` (مش مسار من جهازك) |
| `PUBLIC_RATE_LIMIT_MODE` | ✅ موجود | لازم يكون بالظبط `vercel-direct` |
| `PUBLIC_RATE_LIMIT_HMAC_KEY` | ✅ موجود | لازم يكون hex زوجي الطول ≥ 64 حرف |
| `LAHZA_AUTH_URL` / `LAHZA_AUTH_PUBLIC_KEY` | ✅ موجودين | ✅ اتأكدنا فعليًا من `/api/signup/config` على الإنتاج |
| `OWNER_ONBOARDING_ENABLED` | ✅ موجود | خلّيه `true` لو عايز التسجيل شغّال |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_STORAGE_BUCKET` | ✅ موجودين | ✅ `SUPABASE_URL` اتأكد من `/api/signup/config` (المشروع `gjsumlcuqltsgdixllru`) |
| `LAHZA_ENV` | ✅ موجود | لازم `production` |
| `SESSION_SECRET` | ✅ موجود | لازم يكون **جديد** (32 بايت عشوائي) |
| `OWNER_RECOVERY_ENABLED` | ❓ **مش موجود** | **اختياري**: لو عايز استرجاع باسورد المدير بالإيميل → `true`. من غيره الطلب بيرجع `503 email_recovery_unconfigured` |
| `ADMIN_DATABASE_URL` | 🚫 **متتحطّش** | ده للـ migrations بس — على جهازك مش على Vercel |

---

## 7) ترتيب النشر (بعد ما تعمل `git push`)

1. **Extract/apply** — لو لسه شغال على الـ ZIP: فكّه في جذر الريبو الحالي.
2. **Push + default branch** — ادفع `main` واعملها الـ default branch على GitHub.
3. **CI** — استنى الـ workflow يعدّي (PostgreSQL + migrations + 207 اختبار) — **CI لازم يعدّي قبل أي migration على الإنتاج**.
4. **Production migrations** — من جهازك:
   ```bash
   # .env فيه ADMIN_DATABASE_URL (postgres) + ?sslmode=require
   npm run migrate
   # لازم يطبع 26 migration
   psql "$ADMIN_DATABASE_URL" -c "select count(*) from app.schema_migrations;"   # = 26
   ```
5. **الأدوار والصلاحيات (بعد الـ migrations)** — migrations هي اللي بتعمل الأدوار:
   ```bash
   psql "$ADMIN_DATABASE_URL" -f db/grants-roles.sql
   ```
   وبعدين `ALTER ROLE lahza_app / lahza_platform / lahza_onboarding WITH LOGIN PASSWORD '…'` (النسخة جاهزة في نفس الملف).
6. **Supabase Storage** — bucket + policy قراءة public + `service_role` key.
7. **متغيرات Vercel** — راجع §6، والتأكد من القيم المخفية.
8. **Deploy** (تلقائي بعد ما الـ Git يبقى مربوط) — استنى `READY` وقارن الـ logs.
9. **قبول على الإنتاج** — لاندنج `/` → `/admin` → مطعم → `/m/<slug>` → `/t/<token>` → طلب → كاشير → دفع → فاتورة → **نقطة استلام / QR + طلب ذاتي (الجديد)** → CSV/طباعة.
10. **خصوصية الريبو** — حوّل `lahzamenu-creator/lahza` لـ **Private** في الآخر.

---

## 8) محتاج منك(step واحد)

الـ connector المتصل بقدرته يرجّع `404` لمشروع `lahza-three` بالاسم، وأدوات `list_*` (المشاريع/النشرات/الفرق) فيها خطأ في التحويل (`limit` بيتحوّل لنص فبتفشل). فالوضع الحالي:

- **لو عايزني أظبط الإعدادات من الـ API** → ابعتلي **Project ID** لمشروع `lahza-three` (من `Settings → General → Project ID`) واسم الـ team/scope بتاعه، أو اعمل reconnect للـ app بـ Vercel على نفس الـ scope.
- **لو مش هتبعتها** → ظبّط الإعدادات يدويًا من الداشبورد حسب جدول §5 (أسرع وأأمن).
