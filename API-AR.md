# لحظة | الـ API (المرحلة ٢أ)

كل الطلبات JSON. الفلوس بالقرش (`6500` = ٦٥ جنيه). الأخطاء بالشكل ده: `{"error": "code", "details": {...}}`.

## العميل: `/api/t/:token` (التوكن من الـ QR أو الـ NFC)
| الطلب | الوظيفة |
|---|---|
| `GET /api/t/:token` | المنيو + ألوان ولوجو المطعم + حالة الترابيزة |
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
| `POST /upload` `{kind: logo|item, filename, content_type, data_base64}` | رفع صورة (لوجو/صنف) — بيرجع `{url}` |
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

## قواعد مهمة
- الخدمة على (الإجمالي − الخصم)، والضريبة على (الإجمالي − الخصم + الخدمة). النسب من إعدادات المطعم، وافتراضيها صفر.
- مفيش قفل ترابيزة وفيها طلب لسه الكاشير ماقبلهوش.
- الفاتورة بعد ما تطلع مابتتعدلش ولا بتتمسح.
- لو أكتر من عميل مسجّل على نفس الحساب، الكاشير بيختار مين ياخد الزيارة (`choose_customer`).
- رفع الصور محتاج إعدادات Supabase Storage (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`). محليًا بيشتغل بحفظ الملف في `public/uploads`.
