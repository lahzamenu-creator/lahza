-- Optional restaurant cover shown on the customer menu. Existing venues retain the default appearance.
ALTER TABLE app.tenant_settings ADD COLUMN cover_path text;
