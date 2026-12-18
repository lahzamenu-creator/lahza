ALTER TABLE app.dining_tables
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'table';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'dining_tables_kind_check'
      AND conrelid = 'app.dining_tables'::regclass
  ) THEN
    ALTER TABLE app.dining_tables
      ADD CONSTRAINT dining_tables_kind_check CHECK (kind IN ('table','pickup'));
  END IF;
END $$;

ALTER TABLE app.orders DROP CONSTRAINT IF EXISTS orders_channel_check;
ALTER TABLE app.orders
  ADD CONSTRAINT orders_channel_check CHECK (channel IN ('table','counter','takeaway'));

ALTER TABLE app.orders ADD COLUMN IF NOT EXISTS pickup_number bigint;
CREATE UNIQUE INDEX IF NOT EXISTS orders_pickup_number
  ON app.orders (tenant_id, pickup_number) WHERE pickup_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_pickup_open
  ON app.orders (tenant_id, status) WHERE channel = 'takeaway';