-- 0031_menu_item_special.sql
-- أصناف إعلانية (عروض): المدير يقدر يعلّم صنف إنه «إعلان» —
-- الصنف ده بيظهر في أول المنيو ككارت كبير زي الإعلان، مش جوه قسمه.
-- العادي: false (كل الأصناف زي ما هي).
ALTER TABLE app.menu_items
  ADD COLUMN IF NOT EXISTS is_special boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN app.menu_items.is_special IS 'الصنف ده إعلان: بيظهر في أول المنيو ككارت كبير';
