-- 0036 — حساب أدمن المنصة: تغيير كلمة المرور من اللوحة + آخر دخول + سجل إجراءات
--
-- لازم الأدمن يقدر يغيّر كلمة مروره بنفسه من اللوحة بدل ما كل مرة نعمل
-- create-admin.mjs على السيرفر. التغيير بيعمل بصمة جديدة فكل الجلسات القديمة
-- بتفصل (زي الموظف بالظبط).

-- آخر دخول: بتتحدّث مع كل تسجيل دخول ناجح.
ALTER TABLE app.platform_admins ADD COLUMN last_login_at timestamptz;

-- تغيير كلمة المرور + تحديث آخر دخول (لازم صراحة، الـ GRANT موجود على أعمدة محددة).
GRANT UPDATE (secret_hash, last_login_at) ON app.platform_admins TO lahza_platform;

-- سجل إجراءات أدمن المنصة (من غيّر إيه ومتى).
CREATE TABLE app.platform_admin_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_admin_id uuid REFERENCES app.platform_admins(id),
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE app.platform_admin_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.platform_admin_audit FROM PUBLIC, lahza_app, lahza_platform, lahza_onboarding;
CREATE POLICY platform_admin_audit_all ON app.platform_admin_audit FOR ALL TO lahza_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON app.platform_admin_audit TO lahza_platform;

CREATE INDEX platform_admin_audit_recent ON app.platform_admin_audit (created_at DESC);
