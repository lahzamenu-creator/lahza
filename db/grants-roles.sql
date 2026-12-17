-- ============================================================
--  لحظة | صلاحيات الأدوار (مش migration)
--  شغّله مرة واحدة على الداتابيز الجديدة بعد `npm run migrate`.
--  الغرض: كل رول يبقى able يعمل login ويوصل للجداول بتاعته.
--  ملاحظة: RLS بيفضل شغال — الأدوار دي مايفتحوش صلاحية على بيانات غير المطعم.
-- ============================================================

-- ١) ادّي الباسوردات للأدوار (استخدم باسوردات جديدة من password manager)
ALTER ROLE lahza_app         WITH LOGIN PASSWORD 'APP_ROLE_PASSWORD';
ALTER ROLE lahza_platform    WITH LOGIN PASSWORD 'PLATFORM_ROLE_PASSWORD';
ALTER ROLE lahza_onboarding  WITH LOGIN PASSWORD 'OWNER_ROLE_PASSWORD';

-- ٢) على Supabase: اليوزر اللي بتتصل بيه هو lahza_app.REF_PROJECT (أو postgres)
--    فلوس الأدوار دي (postgres بيلعب دور composite):
-- GRANT lahza_app TO postgres;
-- GRANT lahza_platform TO postgres;
-- GRANT lahza_onboarding TO postgres;

-- ٣) تأكيد إن الـ schema مقفول على العام
REVOKE ALL ON SCHEMA app FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA app FROM PUBLIC;

-- ٤) تأكيدات (اختيارية — شغّلها وارجع بالنتيجة)
-- SELECT count(*) AS migrations FROM app.schema_migrations;              -- لازم 25
-- SELECT count(*) FROM pg_tables WHERE schemaname='app' AND rowsecurity; -- لازم > 0
-- SELECT rolname, rolcanlogin FROM pg_roles WHERE rolname LIKE 'lahza_%';
