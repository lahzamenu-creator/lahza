# لحظة | الـ API

كل الطلبات JSON. الفلوس بالقرش (`6500` = ٦٥ جنيه). الأخطاء بالشكل ده: `{"error": "code", "details": {...}}`.
كل المسارات تحت `/api` (على Vercel: `/api/(.*)` بيتحوّل للدالة `api/index.js`).

## العميل: `/api/t/:token` (التوكن من الـ QR أو الـ NFC)
| الطلب | الوظيفة |
|---|---|
| `GET /api/t/:token` | المنيو + ألوان ولوجو المطعم + حالة الترابيزة. بيرجع لكل قسم `image_path` (لو المدير رفع صورة) ولكل صنف `is_special` (إعلان) و`price_piasters` (السعر النهائي) |
| `POST /api/t/:token/join` `{code}` | الدخول للترابيزة بالكود اللي الكاشير بيديه. ٥ محاولات غلط من نفس الجهاز = قفل ٥ دقايق. و٣٠ محاولة غلط على الكود (من أي أجهزة) = الكود يتلغي (`code_expired`) والكاشير يطلّع كود جديد. اللي دخلوا قبل كده بيكملوا عادي |
| `POST /api/t/:token/orders` `{items:[{item_id, qty, option_ids}], note, idempotency_key}` | طلب. السعر بيتحسب في السيرفر |
| `POST /api/t/:token/takeaway` `{items:[{item_id, qty, option_ids}], note, idempotency_key}` | طلب ذاتي (استلام من الفرع) من غير كود ولا جلسة. بيرجع `{order, duplicate, pickup_number}` والطلب بيتسجل `submitted` (الكاشير بيقبّله) |
| `GET /api/t/:token/takeaway` | طلبات العميل الذاتي وحالتها |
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
| `GET /menu` | كاشير، مدير | المنيو للكاشير (لطلب الكاونتر) — **كل الأصناف بما فيها المخفية**، مع `is_visible` و `category_visible` |
| `PATCH /items/:id/visibility` `{is_visible}` | كاشير، مدير | إظهار/إخفاء صنف من منيو العميل (المطبخ: ٤٠٣). الإخفاء بيمنع العرض بس — الطلب من الكاونتر بيفضل شغال، و `is_available` (خلص) مستقل عن الظهور |
| `POST /calls/:id/done` | كاشير، مدير | قفل نداء |
| `GET /orders?since=` | الكل | الطلبات الحية (التحديث كل كام ثانية) |
| `PATCH /orders/:id` `{status}` | الكل (المطبخ: تحضير/جاهز بس) | تغيير حالة الطلب |
| `POST /counter-orders` | كاشير، مدير | طلب كاونتر يدوي |
| `POST /counter-orders/:id/pay` | كاشير، مدير | دفع طلب الكاونتر + فاتورة |
| `POST /sessions/:id/close` `{payment_method, discount_piasters, customer_id}` | كاشير، مدير | قفل الترابيزة + فاتورة + زيارة الولاء |

## المدير: `/api/s/:slug` (نفس دخول الموظفين، دور manager)
| الطلب | الوظيفة |
|---|---|
| `GET /settings` | قراءة إعدادات المطعم |
| `PATCH /settings` | تعديل إعدادات المطعم (اسم، نوع النشاط، ألوان، ضريبة/خدمة، pay-first، ولاء، روابط، وسائل دفع، أوضاع الطلب...) |
| `POST /upload` `{kind: logo|item|category|cover, filename, content_type, data_base64}` | رفع صورة (لوجو/صنف/قسم/غلاف) — بيرجع `{url}` |
| `GET /menu-admin` | المنيو كامل للإدارة (أقسام + أصناف + إضافات) |
| `POST /categories` | إضافة قسم |
| `PATCH /categories/:id` | تعديل قسم (اسم/ترتيب/إظهار/**`image_path`**) |
| `DELETE /categories/:id` | حذف قسم (لو فاضي) |
| `POST /items` | إضافة صنف (واختياري `is_special` — إعلان) |
| `PATCH /items/:id` | تعديل صنف (سعر/اسم/صورة/متاح/مميز/قسم/**إعلان** `is_special`...) — للمدير بس (الكاشير بيستخدم `/items/:id/visibility`) |
| `DELETE /items/:id` | حذف صنف |
| `POST /items/:id/groups` | إضافة مجموعة إضافات لصنف |
| `PATCH /groups/:id` | تعديل مجموعة إضافات |
| `DELETE /groups/:id` | حذف مجموعة إضافات |
| `POST /groups/:id/options` | إضافة اختيار داخل مجموعة (`price_delta_piasters` فرق السعر و/أو `price_piasters` **سعر نهائي**) |
| `PATCH /options/:id` | تعديل اختيار (`price_piasters: null` = رجوع للفرق العادي) |
| `DELETE /options/:id` | حذف اختيار |
| `GET /manager-tables` | ترابيزات المطعم (مع التوكن بتاع QR ونوعها `kind`) |
| `POST /manager-tables` `{label, kind?}` | إضافة ترابيزة (`kind: table` أو `pickup` لنقطة استلام — محتاجة `takeaway_enabled`) |
| `PATCH /manager-tables/:id` `{name}` | إعادة تسمية ترابيزة |
| `POST /manager-tables/:id/active` `{is_active}` | تفعيل/تعطيل ترابيزة |
| `GET /manager-staff` | موظفو المطعم (كاشير/مطبخ) |
| `PATCH /manager-staff/:id` `{login, display_name, role, is_active}` | تعديل موظف |
| `POST /manager-staff/:id/pin` | إصدار رقم سري مؤقت جديد (القديم يبطل) |
| `GET /dashboard` | ملخص لوحة المدير (مبيعات، طلبات، متوسط السلة...) |
| `GET /dashboard-orders` | آخر الطلبات في الملخص |
| `GET /dashboard-export` | تصدير الملخص (CSV/Excel) |
| `GET /subscription-notice` | تنبيه الاشتراك للمدير |
| `GET /menu-import-status` | هل فيه موديل ذكاء اصطناعي مفعّل ولا لأ |
| `GET /menu-imports` | مسودات استيراد المنيو (آخر ٢٠) |
| `POST /menu-imports` `{text}` أو `{image:{mime,data}}` | تحليل منيو (نص/صورة) → **مسودة** `pending_review` (المنيو الحي ما بيتلمسش) |
| `PATCH /menu-imports/:id` `{categories}` | تعديل المسودة قبل الاعتماد |
| `POST /menu-imports/:id/approve` | اعتماد المسودة → تنزل في المنيو (القسم بنفس الاسم بيتحدّث، والصنف بنفس الاسم بيتحدّث) |
| `DELETE /menu-imports/:id` | ارمي المسودة من غير ما تنشر |

## المنصة: `/api/p` (دخول الأدمن — `POST /api/p/login`)
| الطلب | الوظيفة |
|---|---|
| `GET /tenants` | كل المطاعم |
| `GET /clients` | صفحة عملاء المنصة (مطعم + مين أديره) |
| `GET /incomplete-signups` | تسجيلات ناقصة |
| `POST /clients/:id/subscription` | إجراءات الاشتراك (تفعيل/تمديد/إيقاف) |

## تسجيل المطعم (مقفول افتراضيًا): `/api/owner`
> محتاج `OWNER_ONBOARDING_ENABLED=true` + `OWNER_RECOVERY_ENABLED=true` + `LAHZA_AUTH_URL` + `LAHZA_AUTH_PUBLIC_KEY`.
> من غيرهم بيرجع 503 (`onboarding_disabled` / `email_recovery_unconfigured`).

| الطلب | الوظيفة |
|---|---|
| `GET /owner/session` | جلسة صاحب المطعم (Bearer token من Supabase Auth) |
| `GET /owner/venue` | المطعم المرتبط بالحساب |
| `POST /owner/provision` | إنشاء المطعم (بعد تحقق الكود من البريد) |
| `POST /owner/recover-manager/code` | طلب كود استرجاع المدير |
| `POST /owner/recover-manager` | استرجاع بيانات المدير بالكود |

## استيراد المنيو بالذكاء الاصطناعي

الموديل بيطلع النتيجة **مسودة** (`pending_review`) في جدول `app.menu_import_drafts`.
المنيو الحقيقي ما بينزلش غير لما المدير يعتمد المسودة بـ `POST /menu-imports/:id/approve`.

المزوّدين كلهم بطبقة مجانية، والاتنين بيتبعتوا من الـ env:

| المتغيّر | الوصف |
|---|---|
| `AI_MENU_PROVIDER` | `auto` (افتراضي) أو `groq` / `gemini` / `openrouter` |
| `GROQ_API_KEY` | Groq — موديلات بأوزان مفتوحة (gpt-oss / Qwen)، **النص** |
| `GEMINI_API_KEY` | Gemini — الطبقة المجانية، وهو الوحيد اللي بيقرأ **صور** المنيو |
| `OPENROUTER_API_KEY` | OpenRouter — موديلات `:free` |
| `GROQ_MODEL` / `GEMINI_MODEL` / `OPENROUTER_MODEL` | اختيار موديل مختلف (اختياري) |

### ترتيب المحاولة والموديلات الافتراضية

`auto` بيشتغل كده — لكل نوع مدخل السلسلة مختلفة:

| المدخل | الترتيب | الموديل الافتراضي (والاحتياطي) |
|---|---|---|
| **نص** | `Groq` ← `Gemini` ← `OpenRouter` ← المحلل المحلي | `openai/gpt-oss-120b` ← `qwen/qwen3.8-27b` |
| **صورة** | `Gemini` بس | `gemini-flash-latest` ← `gemini-2.5-flash` |

لو الموديل الأول رجّع خطأ، السيرفر بيجرّب الثاني تلقائيًا من غير ما يوقّف.
المزوّد اللي اشتغل بيفضل ظاهر في لوحة المدير تحت عنوان **«تحليل: …»**.

> ⚠️ الأسماء دي مرتبطة بحسابات مجانية بتتغيّر. لو موديل توقّف، حدّث `*_MODEL` في الـ env
> (الاسم موجود في `GET /api/s/:slug/menu-import-status` و `GET /api/s/:slug/menu-imports`).

لو مفيش أي مفتاح: السيرفر بيستخدم **محلل محلي** بيقرا سطور «اسم + سعر» من النص
المكتوب — فالميزة تفضل شغالة من غير أي إعداد. الصور من غير مفتاح Gemini بترجع خطأ واضح.

### حجم الصورة المسموح
`POST /menu-imports` بيقبل لحد **٦ ميجا** base64. المتصفح بيصغّر الصورة لـ JPEG
بعرض أقصى ١٦٠٠ بكسل قبل الرفع، فصورة المنيو من الموبايل بتوصل من غير مشاكل.

## صور الأقسام والإعلانات والسعر النهائي (اختيارية — تشتغل من غير الـ migration)
- **صورة القسم** (`app.menu_categories.image_path` — migration `0030`): المدير بيختار صورة للقسم من لوحة المنيو، والمظهر بيبان في بانر القسم. العميل مش بيشوف أي صورة غير لما المدير يرفعها.
- **الإعلان** (`app.menu_items.is_special` — migration `0031`): `true` = الصنف بيظهر في أول المنيو ككارت إعلان «عرض خاص» قبل الأقسام.
- **السعر النهائي للاختيار** (`app.options.price_piasters` — migration `0032`): لو محدد، بيستبدل سعر الصنف الأساسي بدل ما يتجمع عليه فرق السعر.
- الأعمدة التلاتة **اختيارية**: لو الـ migration مش متطبّق، المنيو ولوحة المدير بيفتحوا عادي والأعمدة بتترجع `null`/`false` — من غير 500. (انظر `lib/optional-column.mjs`.)

## تدفق الإضافات (مجموعة ورا مجموعة) — ١٩ ديسمبر ٢٠٢٦
- **مفيش أي تغيير في الـ API**: نفس المسارات ونفس bodies ونفس الحقول. التغيير كله في **الواجهة** (ترتيب العرض).
- **العميل (`/t/<token>`) وشاشة الكاشير (`/s/<slug>`):** لما الصنف يكون عليه أكتر من مجموعة إضافات، الورقة **بتعرض مجموعة واحدة في كل وقت** بالترتيب (`option_groups` بالترتيب ده).
  - العميل بينهي المجموعة الحالية وبعدين **تظهر له اللي بعدها** لحد ما يخلص كل الإضافات، وبعدها **زر «أضف للطلب»** بيظهر ويبعت الطلب **عادي**.
  - الطلب المرسل **بيبقى نفس الشكل**: `items: [{ item_id, qty, option_ids: [...] }]` — و`option_ids` فيها **كل** الاختيارات من كل المجموعات بالترتيب.
  - **شرط الإلزامية بيفضل زي ما هو:** كل مجموعة لازم `min_select` اختيار على الأقل (مجموعة `min_select: 0` = اختيارية وبتنقبل «تخطي»)، و`max_select` بيفضل الحد الأعلى للاختيار في نفس المجموعة.
  - **السعر النهائي زي ما هو:** لو الاختيار عليه `price_piasters` (سعر نهائي) بيستبدل سعر الصنف الأساسي، ولو فيه فرق (`price_delta_piasters`) بيتحسب عليه.
- **لوحة المدير (`/m/<slug>`):** ترتيب العرض بس — نموذج «مجموعة جديدة» تحت المجموعات الموجودة، وحقول النماذج تحت بعض.

## ملاحظة على لوحة المدير (`/m/<slug>`)
- تغييرات **١٤ ديسمبر ٢٠٢٦** كانت **شكلية فقط** (CSS + نصوص) — **مفيش أي تغيير في الـ API**: نفس المسارات ونفس bodies ونفس الحقول.
- تغييرات **١٩ ديسمبر ٢٠٢٦** (تدفق الإضافات) برضه **شكلية فقط** — الـ API والـ bodies والـ pricing ما اتغيّرتش.
- المنيو ولوحة_Manager بيفتحوا **من غير** الـ migrations `0031`/`0032` (الأعمدة الاختيارية بترجع `null`/`false`).
- حقول الرفع في `/upload` بقت بتقبل `kind: category` كمان (صورة القسم) — مفيش تغيير في شكل الـ body.

## حدود الطلبات (Rate limits)
| المسار | الحد |
|---|---|
| `POST /api/p/login` | ٣٠ / دقيقة |
| `POST /api/s/:slug/login` · `POST /api/s/:slug/secret` | ٦٠ / دقيقة |
| `POST /api/s/:slug/upload` | ٣٠ / دقيقة |
| `POST /api/t/:token/join` | ٦٠٠ / دقيقة (و٤٠ / كود ترابيزة) |
| `POST /api/t/:token/takeaway` | ٣٠ / دقيقة |
| `POST /api/owner/provision` · `POST /api/owner/recover-manager*` | ٣٠ / دقيقة |

> على Vercel لازم `PUBLIC_RATE_LIMIT_MODE=vercel-direct` + `PUBLIC_RATE_LIMIT_HMAC_KEY` (hex ٦٤+).
> من غيرهم كل المسارات دي ترجع **503 `request_protection_unconfigured`** (و`GET` بيشتغل عادي).

## قواعد مهمة
- الخدمة على (الإجمالي − الخصم)، والضريبة على (الإجمالي − الخصم + الخدمة). النسب من إعدادات المطعم، وافتراضيها صفر.
- مفيش قفل ترابيزة وفيها طلب لسه الكاشير ماقبلهوش.
- الفاتورة بعد ما تطلع مابتتعدلش ولا بتتمسح.
- لو أكتر من عميل مسجّل على نفس الحساب، الكاشير بيختار مين ياخد الزيارة (`choose_customer`).
- **الطلب الذاتي (تيك أواي)**: محتاج `takeaway_enabled` في إعدادات المطعم. نقطة الاستلام ترابيزة من نوع `pickup` (QR بتاعها على الكاونتر) والعميل بيطلب من غير كود. رقم الاستلام (`pickup_number`) بيتسلسل لكل مطعم من ١، والطلب بيتسجل `submitted` عشان الكاشير يقبله (أو ياخد الدفع لو `pay_first` مفعّل). إعادة المحاولة بنفس `idempotency_key` بترجع نفس الطلب ونفس رقم الاستلام من غير تكرار.
- رفع الصور محتاج إعدادات Supabase Storage (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`). محليًا (`LAHZA_ENV=local`) بيشتغل بحفظ الملف في `public/uploads`، وفي الإنتاج من غير الإعدادات دي بيرجع 503 `storage_not_configured`.
- أول دخول للمدير لازم يغيّر الباسورد؛ طول ما `must_change_secret` مش متغيّر، كل صفحات الإدارة بترجع 403 `must_change_secret`.
- حذف صنف عليه طلبات مرفوض (409 `in_use`) — اخفيه أو علّمه "خلص" بدل الحذف.
- `405` لو المسار موجود بس|Method غلط · `404` لو المسار مش موجود · `403` لو الطلب جاي من موقع تاني (`origin` غلط).
