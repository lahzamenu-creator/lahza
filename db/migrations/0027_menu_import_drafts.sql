-- 0027 — استيراد المنيو بالذكاء الاصطناعي (مسودة → مراجعة → اعتماد)
--
-- الفكرة: الموديل بيطلع النتيجة كمسودة في جدول مستقل. المسودة ما بتوصلش
-- للمنيو الحقيقي لحد ما المدير يراجعها ويعتمدها بنفسه — يعني مستحيل حد ينشر
-- منيو بالغلط أو من غير مراجعة.
CREATE TABLE app.menu_import_drafts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES app.tenants(id) ON DELETE CASCADE,
  created_by  uuid REFERENCES app.staff_users(id) ON DELETE SET NULL,
  status      text NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review','approved','discarded')),
  source      text NOT NULL DEFAULT 'text' CHECK (source IN ('text','image')),
  provider    text,
  raw_text    text,
  payload     jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz
);

ALTER TABLE app.menu_import_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.menu_import_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.menu_import_drafts
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());

REVOKE ALL ON app.menu_import_drafts FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.menu_import_drafts TO lahza_app;

CREATE INDEX menu_import_drafts_pending ON app.menu_import_drafts (tenant_id, status, created_at DESC);
