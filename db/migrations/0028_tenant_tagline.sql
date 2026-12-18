-- 0028_tenant_tagline.sql
-- جملة مميزة (tagline) بتظهر في منيو العملاء تحت اسم المطعم.
-- بتتخزن في app.tenant_settings عشان كل مطعم يقدر يكتب جملته بنفسه.

ALTER TABLE app.tenant_settings
  ADD COLUMN IF NOT EXISTS tagline text;

-- سطر الجملة قصير: بنخليها سطر واحد (سطرين على الموبايل).
ALTER TABLE app.tenant_settings
  DROP CONSTRAINT IF EXISTS tenant_settings_tagline_len;
ALTER TABLE app.tenant_settings
  ADD CONSTRAINT tenant_settings_tagline_len CHECK (tagline IS NULL OR length(tagline) <= 160);

COMMENT ON COLUMN app.tenant_settings.tagline IS 'الجملة المميزة اللي بتظهر في منيو العملاء';
