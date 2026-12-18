-- 0030_menu_category_image.sql
-- صورة اختيارية للقسم (image_path).
-- المنيو بيفضل من غير صور افتراضيًا: الصورة بتظهر بس لو المدير رفعها بنفسه
-- من لوحة المدير (القسم ← تعديل ← رفع صورة).
-- نفس قاعدة صنف الصورة: نص اختياري، أقصى 300 حرف.
ALTER TABLE app.menu_categories
  ADD COLUMN image_path text CHECK (image_path IS NULL OR length(image_path) <= 300);
