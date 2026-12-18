-- 0032_option_price.sql
-- سعر نهائي للاختيار (مثال: كوب كبير = 45 جنيه).
-- لو العمود NULL (الوضع الافتراضي) السعر بيتحسب زي الأول:
-- سعر الصنف + سعر إضافي (price_delta_piasters).
-- لو العمود متعبّأ، السعر النهائي للاختيار ده بيستبدل سعر الصنف الأساسي.
ALTER TABLE app.options
  ADD COLUMN IF NOT EXISTS price_piasters bigint;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'app.options'::regclass AND conname = 'options_price_piasters_check'
  ) THEN
    ALTER TABLE app.options
      ADD CONSTRAINT options_price_piasters_check
      CHECK (price_piasters IS NULL OR price_piasters BETWEEN 0 AND 100000000);
  END IF;
END $$;

COMMENT ON COLUMN app.options.price_piasters IS 'السعر النهائي للاختيار (NULL = سعر الصنف + الفرق)';
