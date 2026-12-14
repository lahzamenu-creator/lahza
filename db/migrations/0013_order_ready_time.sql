-- وقت التحضير هو وقت انتقال الحالة إلى جاهز، من غير تخمين للطلبات القديمة.
ALTER TABLE app.orders ADD COLUMN ready_at timestamptz;
CREATE FUNCTION app.record_order_ready_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.status = 'ready' AND OLD.status IS DISTINCT FROM 'ready' AND NEW.ready_at IS NULL THEN
    NEW.ready_at := clock_timestamp();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER orders_record_ready_at BEFORE UPDATE OF status ON app.orders
FOR EACH ROW EXECUTE FUNCTION app.record_order_ready_at();
CREATE INDEX orders_tenant_created ON app.orders (tenant_id, created_at DESC, id DESC);
