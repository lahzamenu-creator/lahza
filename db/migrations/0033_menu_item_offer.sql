-- 0033_menu_item_offer.sql
-- عرض على الصنف: السعر قبل الخصم + نص الإعلان الحر.
--
-- original_price_piasters: السعر القديم اللي المدير كان بيبيع بيه قبل الخصم.
--   اختياري (NULL = مفيش خصم). لازم يكون أكبر من السعر الحالي عشان يبقى فيه خصم.
-- announcement_text: كلام حر يكتبه المدير يظهر في كارت الإعلان بتاع الصنف.
--   اختياري (NULL = الأونر بيستخدم الوصف العادي).
--
-- الأعمدة دي اختيارية في الكود (optional-column.mjs): لو الـ migration لسه ما اتطبقتش
-- المنيو بيفتح عادي من غيرها.
ALTER TABLE app.menu_items
  ADD COLUMN IF NOT EXISTS original_price_piasters bigint,
  ADD COLUMN IF NOT EXISTS announcement_text text;

ALTER TABLE app.menu_items
  DROP CONSTRAINT IF EXISTS menu_items_original_price_check;
ALTER TABLE app.menu_items
  ADD CONSTRAINT menu_items_original_price_check
  CHECK (original_price_piasters IS NULL OR original_price_piasters >= 0);

ALTER TABLE app.menu_items
  DROP CONSTRAINT IF EXISTS menu_items_announcement_text_check;
ALTER TABLE app.menu_items
  ADD CONSTRAINT menu_items_announcement_text_check
  CHECK (announcement_text IS NULL OR length(announcement_text) <= 300);

COMMENT ON COLUMN app.menu_items.original_price_piasters IS 'السعر قبل الخصم (اختياري) — لازم يكون أكبر من السعر الحالي عشان يبقى فيه خصم';
COMMENT ON COLUMN app.menu_items.announcement_text IS 'نص الإعلان الحر (اختياري) — بيظهر في كارت الإعلان';
