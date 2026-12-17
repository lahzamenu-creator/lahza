-- 0026 — الطلب الذاتي (تيك أواي / استلام من الفرع) + نقطة الاستلام
--
-- 1) نقطة الاستلام: "ترابيزة" افتراضية مش لها جلسة ولا كود، الـ QR بتاعها
--    (استيكر على الكاونتر) يفتح صفحة المنيو في وضع استلام من الفرع.
ALTER TABLE app.dining_tables
  ADD COLUMN kind text NOT NULL DEFAULT 'table' CHECK (kind IN ('table','pickup'));

-- 2) قناة الطلب: 'takeaway' = طلب ذاتي بدون جلسة ترابيزة.
--    ملاحظة: القيد القديم (channel='table') = (session_id IS NOT NULL) بيفضل صحيح:
--    طلب التيك أواي مالهوش session_id.
ALTER TABLE app.orders DROP CONSTRAINT orders_channel_check;
ALTER TABLE app.orders ADD CONSTRAINT orders_channel_check CHECK (channel IN ('table','counter','takeaway'));

-- 3) رقم الاستلام: رقم ظاهر للعميل (يسيبه في الكاونتر) ومرقمه بيتسلسل لكل مطعم.
ALTER TABLE app.orders ADD COLUMN pickup_number bigint;
CREATE UNIQUE INDEX orders_pickup_number ON app.orders (tenant_id, pickup_number) WHERE pickup_number IS NOT NULL;
CREATE INDEX orders_pickup_open ON app.orders (tenant_id, status) WHERE channel = 'takeaway';

-- 4) عداد 'pickup' للترقيم (زي 'receipt' بالظبط، بس منفصل عشان رقم الاستلام
--    مايتلخبطش برقم الفاتورة).
--    ملاحظة: بنسيب العداد فاضي هنا — app.next_number('pickup') بيعمل أول رقم = 1
--    لوحده. لو زرعنا قيمة هنا، أول رقم استلام هيبقى 2.
