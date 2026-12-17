# لحظة | الـ API

كل الطلبات JSON. الفلوس بالقرش (`6500` = ٦٥ جنيه). الأخطاء بالشكل ده: `{"error": "code", "details": {...}}`.
كل المسارات تحت `/api` (على Vercel: `/api/(.*)` بيتحوّل للدالة `api/index.js`).

## العميل: `/api/t/:token` (التوكن من الـ QR أو الـ NFC)
| الطلب | الوظيفة |
|---|---|
| `GET /api/t/:token` | المنيو + ألوان ولوجو/غلاف المطعم + حالة الترابيزة |
| `GET /api/t/:token/table-status` | حالة عامة للترابيزة: مفتوحة أم لا، من غير كشف الكود |
| `POST /api/t/:token/visit` `{}` | تسجيل زيارة QR لتنبيه الكاشير إذا كانت الترابيزة فاضية؛ الطلبات المتكررة تتجمع خلال ٣٠ ثانية |
| `POST /api/t/:token/join` `{code}` | الدخول للترابيزة بالكود اللي الكاشير بيديه. ٥ محاولات غلط من نفس الجهاز = قفل ٥ دقايق. و٣٠ محاولة غلط على الكود (من أي أجهزة) = الكود يتلغي (`code_expired`) والكاشير يطلّع كود جديد. اللي دخلوا قبل كده بيكملوا عادي |
| `POST /api/t/:token/orders` `{items:[{item_id, qty, option_ids}], note, idempotency_key}` | طلب. السعر بيتحسب في السيرفر |
| `GET /api/t/:token/session` | طلبات الترابيزة وحالتها |
| `POST /api/t/:token/calls` `{kind: call_waiter \| request_bill}` | نداء الجرسون / طلب الحساب |
| `POST /api/t/:token/customer` `{phone, nickname, accepts_offers}` | تسجيل العميل للولاء |

## الموظفين: `/api/s/:slug`
| الطلب | مين | الوظيفة |
|---|---|---|
| `POST /login` `{login, secret}` | الكل | دخول (٥ محاولات غلط = قفل ١٥ دقيقة) |
| `POST /logout` · `GET /me` · `POST /secret` `{current, next}` | الكل | خروج، بياناتي، تغيير الباسورد/PIN |
| `GET /floor` | كاشير، مدير | الترابيزات والجلسات والنداءات |
| `POST /tables/:id/open` | كاشير، مدير | فتح ترابيزة بكود ٤ أرقام |
| `POST /sessions/:id/new-code` | كاشير، مدير | كود جديد للترابيزة (بيصفّر المحاولات) |
| `GET /menu` | كاشير، مدير | المنيو للكاشير (لطلب الكاونتر) |
| `POST /calls/:id/done` | كاشير، مدير | قفل نداء |
| `GET /orders?since=<ISO>&after=<cursor>` | الكل | الطلبات الحية/المتغيرة؛ الاستجابة فيها `cursor` و`next` للتصفح |
| `PATCH /orders/:id` `{status}` | الكل (المطبخ: تحضير/جاهز بس) | تغيير حالة الطلب |
| `POST /counter-orders` | كاشير، مدير | طلب كاونتر يدوي |
| `POST /counter-orders/:id/pay` · `POST /orders/:id/pay` | كاشير، مدير | دفع طلب + فاتورة؛ دفع طلب الطاولة الفردي متاح مع `pay_first` فقط |
| `GET /orders/:id/receipt` | كاشير، مدير | استرجاع الفاتورة بعد فقدان رد الدفع، من غير إصدار فاتورة جديدة |
| `GET /sessions/:id/orders` · `GET /sessions/:id/receipt` | كاشير، مدير | معاينة طلبات الجلسة المفتوحة أو استرجاع فاتورتها بعد الإغلاق |
| `POST /sessions/:id/close` `{payment_method, discount_piasters?, customer_id?}` | كاشير، مدير | قفل الترابيزة + فاتورة + زيارة الولاء |

## المدير: `/api/s/:slug` (نفس دخول الموظفين، دور manager)
| الطلب | الوظيفة |
|---|---|
| `GET /settings` | قراءة إعدادات المطعم |
| `PATCH /settings` | تعديل إعدادات المطعم (اسم، نوع النشاط، ألوان، ضريبة/خدمة، pay-first، ولاء، روابط، وسائل دفع، أوضاع الطلب، مسارات اللوجو/الغلاف...) |
| `POST /upload` `{kind: logo|item|cover, filename, content_type, data_base64}` | رفع صورة (لوجو/صنف/غلاف) — بيرجع `{url}` |
| `GET /menu-admin` | المنيو كامل للإدارة (أقسام + أصناف + إضافات) |
| `POST /categories` | إضافة قسم |
| `PATCH /categories/:id` | تعديل قسم (اسم/ترتيب/إظهار) |
| `DELETE /categories/:id` | حذف قسم (لو فاضي) |
| `POST /items` | إضافة صنف |
| `PATCH /items/:id` | تعديل صنف (سعر/اسم/صورة/متاح/مميز/قسم...) |
| `DELETE /items/:id` | حذف صنف |
| `POST /items/:id/groups` | إضافة مجموعة إضافات لصنف |
| `PATCH /groups/:id` | تعديل مجموعة إضافات |
| `DELETE /groups/:id` | حذف مجموعة إضافات |
| `POST /groups/:id/options` | إضافة اختيار داخل مجموعة |
| `PATCH /options/:id` | تعديل اختيار |
| `DELETE /options/:id` | حذف اختيار |
| `GET /manager-tables` | ترابيزات المطعم (مع التوكن بتاع QR) |
| `POST /manager-tables` `{label}` | إضافة ترابيزة |
| `PATCH /manager-tables/:id` `{label}` | إعادة تسمية ترابيزة |
| `POST /manager-tables/:id/active` `{active}` | تفعيل/تعطيل ترابيزة |
| `GET /manager-staff` | موظفو المطعم (كاشير/مطبخ) |
| `PATCH /manager-staff/:id` `{login?, display_name?}` | تعديل اسم الموظف أو اسم الدخول (تغيير الدور/التفعيل غير متاح من هذا المسار) |
| `POST /manager-staff/:id/pin` | إصدار رقم سري مؤقت جديد (القديم يبطل) |
| `GET /dashboard` | ملخص لوحة المدير (مبيعات، طلبات، متوسط السلة...) |
| `GET /dashboard-orders?period=&from=&to=&offset=` | طلبات فترة التقرير (المخرجات على صفحات من ٥٠) |
| `GET /dashboard-export?period=&from=&to=&format=csv|xlsx|print` | تصدير التقرير؛ الصيغة الافتراضية CSV، و`print` صفحة طباعة/حفظ PDF |
| `GET /subscription-notice` | تنبيه الاشتراك للمدير |

## المنصة: `/api/p` (دخول الأدمن — `POST /api/p/login`)
| الطلب | الوظيفة |
|---|---|
| `GET /tenants` | كل المطاعم |
| `GET /clients` | صفحة عملاء المنصة (مطعم + مين أديره) |
| `GET /incomplete-signups` | تسجيلات ناقصة |
| `POST /clients/:id/subscription` | إجراءات الاشتراك (تفعيل/تمديد/إيقاف) |

## تسجيل المطعم (مقفول افتراضيًا): `/api/owner` و`/api/signup/config`
> التسجيل محتاج `OWNER_ONBOARDING_ENABLED=true` و`OWNER_DATABASE_URL` و`LAHZA_AUTH_URL` و`LAHZA_AUTH_PUBLIC_KEY`.
> استرجاع كلمة مرور حساب صاحب المكان يتم من Supabase Auth مع تشغيل التسجيل؛ يجب أن يرسل قالب **Reset password** المتغير `{{ .Token }}` لأن الصفحة تطلب OTP رقميًا.
> استرجاع بيانات دخول المدير داخل المطعم ميزة منفصلة، ولا تظهر/تعمل إلا مع `OWNER_RECOVERY_ENABLED=true` وقالب Magic link/OTP الذي يعرض `{{ .Token }}`.
> من غير إعداد التسجيل بيرجع `503 onboarding_disabled`؛ ومن غير إعداد استرجاع المدير بيرجع `503 email_recovery_unconfigured`.

| الطلب | الوظيفة |
|---|---|
| `GET /api/signup/config` | إعداد Supabase العام للواجهة (الرابط والمفتاح العام وكون استرجاع المدير مفعّلًا)؛ لا يعيد أسرار قاعدة البيانات |
| `GET /owner/session` | جلسة صاحب المطعم (Bearer token من Supabase Auth) |
| `GET /owner/venue` | المطعم المرتبط بالحساب |
| `POST /owner/provision` | إنشاء المطعم (بعد تحقق الكود من البريد) |
| `POST /owner/recover-manager/code` | طلب كود استرجاع المدير |
| `POST /owner/recover-manager` | استرجاع بيانات المدير بالكود |

## حدود الطلبات (Rate limits)
| المسار | الحد |
|---|---|
| `POST /api/p/login` | ٣٠ / دقيقة |
| `POST /api/s/:slug/login` · `POST /api/s/:slug/secret` | ٦٠ / دقيقة |
| `POST /api/s/:slug/upload` | ٣٠ / دقيقة |
| `POST /api/t/:token/join` | ٦٠٠ / دقيقة (و٤٠ / كود ترابيزة) |
| `POST /api/owner/provision` · `POST /api/owner/recover-manager*` | ٣٠ / دقيقة |

> على Vercel لازم `PUBLIC_RATE_LIMIT_MODE=vercel-direct` + `PUBLIC_RATE_LIMIT_HMAC_KEY` (hex ٦٤+).
> من غيرهم كل المسارات دي ترجع **503 `request_protection_unconfigured`** (و`GET` بيشتغل عادي).

## قواعد مهمة
- الخدمة على (الإجمالي − الخصم)، والضريبة على (الإجمالي − الخصم + الخدمة). النسب من إعدادات المطعم، وافتراضيها صفر.
- مفيش قفل ترابيزة وفيها طلب لسه الكاشير ماقبلهوش.
- الفاتورة بعد ما تطلع مابتتعدلش ولا بتتمسح.
- لو أكتر من عميل مسجّل على نفس الحساب، الكاشير بيختار مين ياخد الزيارة (`choose_customer`).
- رفع الصور محتاج إعدادات Supabase Storage (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`). محليًا (`LAHZA_ENV=local`) بيشتغل بحفظ الملف في `public/uploads`، وفي الإنتاج من غير الإعدادات دي بيرجع 503 `storage_not_configured`.
- أول دخول للمدير لازم يغيّر الباسورد؛ طول ما `must_change_secret` مش متغيّر، كل صفحات الإدارة بترجع 403 `must_change_secret`.
- فترات التقارير: `today`, `yesterday`, `last_7_days`, `this_month`, `last_week`, `last_month`، أو `custom` مع `from=YYYY-MM-DD&to=YYYY-MM-DD` (حد أقصى ٣٦٦ يومًا، بتوقيت القاهرة).
- `takeaway_enabled` و`delivery_enabled` إعدادات فقط حاليًا؛ لا يوجد تدفق طلب للـ takeaway أو delivery.
- رقم هاتف الولاء لا يُتحقق منه بـ OTP حاليًا؛ لا تعتبره إثبات ملكية الحساب.
- إنشاء المطاعم من لوحة المنصة متوقف: `POST /api/p/tenants` يرجع 410 `platform_creation_removed`. التسجيل الذاتي مقفول افتراضيًا.
- حذف صنف عليه طلبات مرفوض (409 `in_use`) — اخفيه أو علّمه "خلص" بدل الحذف.
- `405` لو المسار موجود بس | Method غلط · `404` لو المسار مش موجود · `403` لو الطلب جاي من موقع تاني (`origin` غلط).
