-- 0034_customer_lookup_indexes.sql
-- فهارسLookup للعملاء المسجّلين.
--
-- قسم «العملاء» في لوحة المدير بيجمع لكل عميل: عدد الطلبات، إجمالي المدفوع،
-- وعدد الزيارات. الحاجات دي بتتقرأ من app.orders و app.receipts بفلتر
-- customer_id — و مافيش فهرس على العمود ده (البوستجريس مابيبنيش فهرس تلقائي
-- ل стор العميل في الـ foreign key). بدون الفهارس دي، كل عميل بيعمل مسح كامل
-- للجدولين، وده بيبقى بطيء مع طول الوقت.
--
-- الفهرس جزئي (WHERE customer_id IS NOT NULL) لأن أغلب الطلبات والفواتير
-- مش ليها عميل مسجّل، فالفهرس بيفضل صغير.
CREATE INDEX IF NOT EXISTS orders_customer
  ON app.orders (tenant_id, customer_id)
  WHERE customer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS receipts_customer
  ON app.receipts (tenant_id, customer_id)
  WHERE customer_id IS NOT NULL;

COMMENT ON INDEX app.orders_customer IS 'قسم العملاء في لوحة المدير: طلبات كل عميل مسجّل';
COMMENT ON INDEX app.receipts_customer IS 'قسم العملاء في لوحة المدير: مدفوعات كل عميل مسجّل';
