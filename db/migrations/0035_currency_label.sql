-- 0035 — رمز العملة (اختياري) في إعدادات المطعم.
--
-- الطلب: الأسعار تبان الرقم بس من غير «ج.م» ورا كل رقم، والمدير هو اللي
-- يقرر يحط وحدة العملة (ولو حط) — يعني «ج.م» أو «EGP» أو «ريال» أو فاضي خالص.
--
-- العمود اختياري: التطبيق بيشتغل قبل ما الـ migration تتطبّق (بيقراها بـ
-- to_jsonb من غير ما يحتاج العمود) وبعدها كمان. الافتراضي فاضي = رقم بس.
ALTER TABLE app.tenant_settings
  ADD COLUMN IF NOT EXISTS currency_label text NOT NULL DEFAULT ''
  CHECK (length(currency_label) <= 12);

COMMENT ON COLUMN app.tenant_settings.currency_label IS
  'وحدة العملة اللي بتظهر جنب السعر (فاضي = رقم بس) — المدير يحدّدها من الإعدادات';
