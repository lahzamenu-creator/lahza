-- Draft only. Apply only with the complete owner-onboarding migration set, after testing
-- role membership, existing operations, and rollback on a non-production database.
-- Platform admins manage existing tenants; creating tenants is not their function.
REVOKE EXECUTE ON FUNCTION app.create_tenant(text,text,int,text,text,text,text,text) FROM lahza_platform;
REVOKE INSERT ON app.tenants FROM lahza_platform;
