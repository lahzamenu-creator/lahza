-- تنبيه واحد لكل ترابيزة، من غير بيانات شخصية عن الزائر.
CREATE TABLE app.table_visit_alerts (
  tenant_id uuid NOT NULL REFERENCES app.tenants(id) ON DELETE CASCADE,
  table_id uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  handled_at timestamptz,
  PRIMARY KEY (tenant_id, table_id),
  FOREIGN KEY (tenant_id, table_id) REFERENCES app.dining_tables(tenant_id, id) ON DELETE CASCADE
);
ALTER TABLE app.table_visit_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.table_visit_alerts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.table_visit_alerts
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
REVOKE ALL ON app.table_visit_alerts FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON app.table_visit_alerts TO lahza_app;
