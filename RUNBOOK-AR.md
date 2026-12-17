# لحظة | دليل التنفيذ النهائي — من الكود ل الإنتاج

> الترتيب ده **مرقّم ومتسلسل**. متقفزش خطوة. كل خطوة فيهاVerification واضح إنك عملتها صح.
> إنشاء: 2026-12-17 · الحالة: **جاهز للنشر، الإنتاج لسه على النسخة القديمة وشغّال**.

---

## 0) الحالة الآن (كل حاجة متحقَّق منها)

| البند | الحالة |
|---|---|
| الكود | جاهز ومتحقَّق: **26 migration** · **207 اختبار** (198 عدّي + 9 متخطّى) · **9/9** اختبارات تسجيل · 0 فشل |
| الفرع المحلي | `main` = `48215a5` (تلات commits فوق base `97e6fab`) |
| الإنتاج الحالي | `https://lahza-three.vercel.app/` شغّال على **`97e6fab`** (نفسه base) — يعني **لسه مفيش أي نشر للنسخة الجديدة** |
| الملفات الجاهزة | `/home/user/lahza-prod-hardened.zip` (138 ملف) · `/home/user/lahza-ci-and-takeaway.patch` (3 commits) |
| Vercel | **مفيش وصول للـ API** لمشروع الإنتاج من الـ connector (المشروع `prj_7lgaKEWwPPKJ4k6hkha8A7tw9OSy` → 404). الإعدادات بتتعمل من الداشبورد (خطوة 9) |

> ✅ اتأكدت إن production شغّال صح دلوقتي: الـ DB متوصل (`/api/t/<token>` بيرجع 404 من غير 500)، و`/api/owner/session` بيرجع 401 صح، و`/api/signup/config` بيرجع 200 بـ Supabase `gjsumlcuqltsgdixllru`.

---

## 1) المرحلة الأولى — دلوقتي (آمنة، ومفيش نشر)

> ⚠️ **مهم:** بعد ما تعمل step 3 (الـ push)، لو Vercel مربوط بالريبو الجديد والـ production branch = `main`، **النشر هيحصل فورًا** قبل الـ migrations (وهيدّي 500 على ميزة الاستلام الجديدة).
> عشان كده: قبل الـ push، تأكد إن **production branch لسه `mo-lahza`** (أو اعمل deploy يدوي بعد الـ migrations). التفاصيل في step 9 و step 12.

1. **ارفع الـ ZIP** — `/home/user/lahza-prod-hardened.zip` → فكّه في **جذر الريبو الحالي** (`lahzamenu-creator/lahza`) فوق الملفات الموجودة (هو نفسه base + تعديلاتنا).
2. **Commit + Push**:
   ```bash
   git status                 # لازم يبان ملفاتنا الجديدة
   git add -A && git commit -m "feat: takeaway self-order + CI hardening + docs"
   git push -u origin main
   ```
   (لو الـ push مرفوض: `git push origin main:refs/heads/main` — والتأكد إن الـ remote صح: `git remote -v`).
3. **Default branch على GitHub** → **Settings → Branches → Default branch = `main`**.
4. **CI** → تابِع الـ Actions لحد ✅. لازم يعدّي **قبل** أي migration على الإنتاج. لو فشل: الـ logs فيها diagnostics جاهزة (pg_stat_activity + settings + logs) — ابعتلي اللوج.
5. **مراجعة سريعة** إن الـ production branch في Vercel لسه على `mo-lahza` (يعني الـ push ده مانشرش حاجة). لو `main` → راجع step 9 قبل ما تكمل.

---

## 2) المرحلة التانية — تجهيز الإنتاج (قبل النشر)

6. **Migrations على الإنتاج** (من جهازك، بعد ما CI يعدّي):
   ```bash
   # .env فيه ADMIN_DATABASE_URL (دور postgres) + ?sslmode=require
   npm install
   npm run migrate
   # لازم يطبع 26 migration
   psql "$ADMIN_DATABASE_URL" -c "select count(*) from app.schema_migrations;"   # = 26
   ```
7. **الأدوار والصلاحيات (بعد الـ migrations — الترتيب ده إجباري)**:
   ```bash
   psql "$ADMIN_DATABASE_URL" -f db/grants-roles.sql
   ```
   (الملف ده بيعمل `GRANT`s + `ALTER ROLE ... WITH LOGIN PASSWORD` للأدوار `lahza_app` / `lahza_platform` / `lahza_onboarding` — عدّل الباسوردات قبل ما تشغّله.)
   > من غير الخطوة دي: `permission denied for schema app` على كل طلبات المطعم.
8. **Supabase Storage**: bucket + policy قراءة **public** + `SUPABASE_SERVICE_ROLE_KEY` (مش anon) + `SUPABASE_STORAGE_BUCKET`.
9. **Vercel — متغيرات البيئة** (Production): راجع الجدول في [`VERCEL-TARGET-AR.md` §6](VERCEL-TARGET-AR.md). ظبّط القيم المخفية:
   - `LAHZA_ENV=production`
   - `PUBLIC_RATE_LIMIT_MODE=vercel-direct`
   - `PUBLIC_RATE_LIMIT_HMAC_KEY` = hex زوجي ≥ 64 حرف
   - `PG_SSL_CA_FILE` = المسار اللي شغّال فعلاً على Vercel (`/var/task/prod-ca-2021.crt` — الـ CA بيتضمّن من `vercel.json`)، **متسيبهاش على مسار من جهازك**
   - `OWNER_RECOVERY_ENABLED=true` ← **أنت قولت إنك هتضيفه بنفسك بعد ما أخلص**
   - `ADMIN_DATABASE_URL` **متحطّش** على Vercel
10. **Vercel — إعدادات المشروع** (من الداشبورد، لأن الـ API مش موصول):

    | الإعداد | القيمة المطلوبة |
    |---|---|
    | Framework Preset | **Other** |
    | Build Command | **فاضي** (مفيش script اسمه `build`؛ `npm run build` بيفشل) |
    | Install Command | **فاضي** |
    | Output Directory | **`public`** |
    | Root Directory | **فاضي** |
    | Node.js Version | **`24.x`** (حسب `engines`) |
    | Function Region | **`fra1`** (`vercel.json` فيه `regions: ["fra1"]`) |
    | Git Repository | **`lahzamenu-creator/lahza`** |
    | Production Branch | **`main`** — *دلوقتي سيبها `mo-lahza`؛ غيّرها في step 12* |
    | Automatic Deployments | **مفعّل** (بعد ما تبقى جاهز) |

---

## 3) المرحلة التالتة — النشر

11. **تأكيد جاهزية الإنتاج**: migrations ✅ (26) · grants ✅ · storage ✅ · متغيرات ✅.
12. **فعّل النشر**: Vercel → **Settings → Git → Production Branch = `main`** → (اختياري) **Redeploy** لو مفيش deployment جديد اتعمل. انتظر `READY` واقرأ الـ logs.
13. **تأكّد إن النسخة الجديدة هي اللي شغّالة**:
    ```bash
    curl -s https://lahza-three.vercel.app/t.html | grep -c "takeaway"   # لازم > 0
    curl -s -X POST -H 'content-type: application/json' -d '{"items":[]}' \
      -w "\n%{http_code}\n" https://lahza-three.vercel.app/api/t/<22-حرف>/takeaway   # 422 مش 404
    ```

---

## 4) المرحلة الرابعة — قبول على الإنتاج (١٠ دقايق)

- [ ] `/` بيفتح + "سجّل مطعمك".
- [ ] `/admin` → login → إنشاء مطعم (slug + token).
- [ ] `/m/<slug>` → أول دخول بيطلب تغيير الباسورد → بعد التغيير بيفتح.
- [ ] `/s/<slug>` → دخول الكاشير بالـ PIN (لو 503 → راجع `PUBLIC_RATE_LIMIT_*`).
- [ ] `/t/<token>` → المنيو + "ادخل الترابيزة" (نفس الـ 503 لو rate limit ناقص).
- [ ] طلب من العميل → ظهر عند الكاشير → تغيير الحالة → الدفع → **الفاتورة**.
- [ ] **الجديد**: المدير → نقطة استلام → **QR** → افتح الـ QR على موبايل → طلب ذاتي من غير ترابيزة → **رقم استلام متسلسل (1، 2، …)** → retry نفس الطلب → **نفس الطلب ونفس الرقم** (idempotency).
- [ ] الكاشير/المطبخ: الطلبات الذاتية ظاهرة + تغيير الحالة (مقبول/تجهيز/جاهز) + **"استلام من الفرع"** في الفاتورة.
- [ ] المدير: CSV + طباعة بيظهروا "استلام من الفرع".

---

## 5) لو في مشكلة — الرجوع (أسرع من دقيقة)

1. **رجوع الكود**: Vercel → **Deployments → آخر deployment على `97e6fab` → Redeploy/Promote**. الموقع بيرجع للنسخة القديمة فورًا.
2. **الـ DB**: الـ migrations **إضافية** (جداول/عمود جديد) — النسخة القديمة `97e6fab` بتتجاهلها عادي، يعني الرجوع آمن من غير rollback.
3. **السبب الشائع**: 500 على `/api/s/...` أو `/api/t/...` = صلاحيات الأدوار ناقصة (step 7) · 503 `request_protection_unconfigured` = `PUBLIC_RATE_LIMIT_*` ناقصين · 403 `cross_origin_forbidden` = طلب من دومين تاني.

---

## 6) آخر حاجة

- [ ] حوّل `lahzamenu-creator/lahza` لـ **Private** (الكود proprietary) — بعد ما acceptance يعدّي.
- [ ] snapshot/backup للداتابيز قبل أول عميل حقيقي.

## ملاحظات
- مشروع `lahza` القديم (`lahza-pi.vercel.app`، Demo من ريبو `mohamed1data/---Lahza`) — **متعدّلش**، هو مش مشروع الإنتاج.
- كل الكود والاختبارات والتوثيق: [`VERCEL-TARGET-AR.md`](VERCEL-TARGET-AR.md) · [`DEPLOY-AR.md`](DEPLOY-AR.md) · [`PROD-CHECKLIST-AR.md`](PROD-CHECKLIST-AR.md) · [`API-AR.md`](API-AR.md)
