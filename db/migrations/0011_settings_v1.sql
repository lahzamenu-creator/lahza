-- 0011 — إعدادات مرنة للمطعم (نوع النشاط، أوضاع الطلب، وسائل الدفع المتاحة)
ALTER TABLE app.tenant_settings
  ADD COLUMN business_type text NOT NULL DEFAULT 'cafe' CHECK (business_type IN ('cafe', 'restaurant')),
  ADD COLUMN delivery_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN takeaway_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN pay_cash boolean NOT NULL DEFAULT true,
  ADD COLUMN pay_card boolean NOT NULL DEFAULT false,
  ADD COLUMN pay_wallet boolean NOT NULL DEFAULT false;
