-- 0029_tenant_name_update.sql
-- إصلاح: مدير المطعم مكانش يقدر يحفظ اسم المطعم.
-- السبب: رول lahza_app كان عنده SELECT بس على app.tenants، فأي حفظ لإعدادات
-- المطعم (الاسم) كان بيرجع 500 وبيسيب باقي التغييرات محفوظة.
-- الحل: صلاحية UPDATE على عمود name بس (مش كل الأعمدة)، مع policy RLS
-- بتسمح بالكتابة على صف المطعم نفسه بس — نفس عزل باقي الجداول.

GRANT UPDATE (name) ON app.tenants TO lahza_app;

DROP POLICY IF EXISTS app_own_tenant_update ON app.tenants;
CREATE POLICY app_own_tenant_update ON app.tenants FOR UPDATE TO lahza_app
  USING (id = app.current_tenant())
  WITH CHECK (id = app.current_tenant());
