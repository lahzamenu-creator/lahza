-- ============================================================
--  لحظة | إعادة تطبيق 0026 (الطلب الذاتي / تيك أواي + نقطة الاستلام)
--  ده مش migration — بيتنفّذ يدوي على Supabase.
--
--  امتى تحتاجه؟
--  لو 0026 اتطبّق على الإنتاج من غير ما يتسجّل في app.schema_migrations
--  (مثلًا اتنفّذ من الـ SQL Editor بإيدك)، فـ `npm run migrate` هيلاقي
--  الأعمدة موجودة ويقف بـ "column already exists".
--
--  آمن للتكرار: كل الـ Statements idempotent، فتقدر تشغّله أكتر من مرة
--  من غير أخطاء.
--
--  ملاحظة مهمة: الملف ده مش بيلمس 0026 في db/migrations/ ولا بصمته.
--  الـ migration نفسه اتسجّل في الإنتاج بالبصمة
--  cb98957b5acb64573eca20d2dba43532bbd43deefb5123b348848c049b0984fb
--  ولسه زي ما هو — سطر الـ migration تاريخ، مش ملف يتعدّل.
-- ============================================================

-- 1) نقطة الاستلام: "ترابيزة" افتراضية مش لها جلسة ولا كود، الـ QR بتاعها
--    (استيكر على الكاونتر) يفتح صفحة المنيو في وضع استلام من الفرع.
--    الـ CHECK بيتضاف لوحده جوّه DO block (لأن العمود بيتضاف بـ IF NOT EXISTS).
ALTER TABLE app.dining_tables
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'table';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'dining_tables_kind_check'
      AND conrelid = 'app.dining_tables'::regclass
  ) THEN
    ALTER TABLE app.dining_tables
      ADD CONSTRAINT dining_tables_kind_check CHECK (kind IN ('table','pickup'));
  END IF;
END $$;

-- 2) قناة الطلب: 'takeaway' = طلب ذاتي بدون جلسة ترابيزة.
--    ملاحظة: القيد القديم (channel='table') = (session_id IS NOT NULL) بيفضل صحيح:
--    طلب التيك أواي مالهوش session_id.
ALTER TABLE app.orders DROP CONSTRAINT IF EXISTS orders_channel_check;
ALTER TABLE app.orders
  ADD CONSTRAINT orders_channel_check CHECK (channel IN ('table','counter','takeaway'));

-- 3) رقم الاستلام: رقم ظاهر للعميل (يسيبه في الكاونتر) ومرقمه بيتسلسل لكل مطعم.
ALTER TABLE app.orders ADD COLUMN IF NOT EXISTS pickup_number bigint;
CREATE UNIQUE INDEX IF NOT EXISTS orders_pickup_number
  ON app.orders (tenant_id, pickup_number) WHERE pickup_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_pickup_open
  ON app.orders (tenant_id, status) WHERE channel = 'takeaway';

-- 4) عداد 'pickup' للترقيم (زي 'receipt' بالظبط، بس منفصل عشان رقم الاستلام
--    مايتلخبطش برقم الفاتورة).
--    ملاحظة: بنسيب العداد فاضي هنا — app.next_number('pickup') بيعمل أول رقم = 1
--    لوحده. لو زرعنا قيمة هنا، أول رقم استلام هيبقى 2.
