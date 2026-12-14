-- Preserve the existing name and all historical order snapshots.
-- English is optional; an empty value means fall back to the existing name.
ALTER TABLE app.menu_items ADD COLUMN name_en text NOT NULL DEFAULT '' CHECK (char_length(btrim(name_en)) <= 80);
