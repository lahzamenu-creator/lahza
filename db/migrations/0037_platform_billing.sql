-- Platform billing ledger. Amounts are stored as integer piasters; this table is
-- platform-only and deliberately has no tenant-facing grants or policies.
CREATE TABLE app.platform_billing_settings (
  id smallint PRIMARY KEY CHECK (id = 1),
  price_3_months_piasters bigint NOT NULL DEFAULT 0 CHECK (price_3_months_piasters >= 0),
  price_12_months_piasters bigint NOT NULL DEFAULT 0 CHECK (price_12_months_piasters >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO app.platform_billing_settings(id) VALUES (1) ON CONFLICT DO NOTHING;

CREATE TABLE app.platform_billing_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_audit_id uuid UNIQUE REFERENCES app.platform_subscription_audit(id),
  request_id uuid UNIQUE,
  tenant_id uuid REFERENCES app.tenants(id) ON DELETE SET NULL,
  tenant_snapshot text NOT NULL,
  platform_admin_id uuid NOT NULL REFERENCES app.platform_admins(id),
  plan text NOT NULL CHECK (plan IN ('renew_3_months','renew_12_months','manual')),
  amount_piasters bigint NOT NULL CHECK (amount_piasters >= 0),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((plan='manual') = (request_id IS NOT NULL))
);
CREATE INDEX platform_billing_invoices_tenant_created_idx ON app.platform_billing_invoices(tenant_id, created_at DESC);

CREATE TABLE app.platform_billing_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL UNIQUE,
  invoice_id uuid NOT NULL REFERENCES app.platform_billing_invoices(id),
  amount_piasters bigint NOT NULL CHECK (amount_piasters > 0),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  platform_admin_id uuid NOT NULL REFERENCES app.platform_admins(id),
  paid_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_billing_payments_invoice_idx ON app.platform_billing_payments(invoice_id, paid_at, id);

ALTER TABLE app.platform_billing_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.platform_billing_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.platform_billing_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.platform_billing_settings, app.platform_billing_invoices, app.platform_billing_payments FROM PUBLIC, lahza_app, lahza_platform, lahza_onboarding;

CREATE FUNCTION app.platform_billing_settings_get()
RETURNS TABLE(price_3_months_piasters bigint, price_12_months_piasters bigint, currency text, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.price_3_months_piasters,s.price_12_months_piasters,'EGP'::text,s.updated_at
  FROM app.platform_billing_settings s WHERE s.id=1
$$;
REVOKE ALL ON FUNCTION app.platform_billing_settings_get() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_billing_settings_get() TO lahza_platform;

CREATE FUNCTION app.platform_billing_settings_set(p_admin uuid,p_3 bigint,p_12 bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_3 IS NULL OR p_12 IS NULL OR p_3 < 0 OR p_12 < 0 OR p_3 > 999999999999 OR p_12 > 999999999999 THEN
    RAISE EXCEPTION 'invalid billing price' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.platform_admins WHERE id=p_admin AND active) THEN
    RAISE EXCEPTION 'invalid administrator' USING ERRCODE='42501';
  END IF;
  UPDATE app.platform_billing_settings SET price_3_months_piasters=p_3,price_12_months_piasters=p_12,updated_at=now() WHERE id=1;
END $$;
REVOKE ALL ON FUNCTION app.platform_billing_settings_set(uuid,bigint,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_billing_settings_set(uuid,bigint,bigint) TO lahza_platform;

-- Every successful paid-term renewal creates exactly one immutable receivable,
-- using the price configured at that time. Retries are safe via unique audit ID.
CREATE FUNCTION app.make_platform_billing_invoice()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_amount bigint; v_invoice uuid; v_snapshot text;
BEGIN
  IF NEW.action='renew_3_months' THEN
    SELECT price_3_months_piasters INTO v_amount FROM app.platform_billing_settings WHERE id=1;
  ELSIF NEW.action='renew_12_months' THEN
    SELECT price_12_months_piasters INTO v_amount FROM app.platform_billing_settings WHERE id=1;
  ELSE
    RETURN NEW;
  END IF;
  IF coalesce(v_amount,0)<=0 THEN RAISE EXCEPTION 'subscription price not set' USING ERRCODE='P0001'; END IF;
  SELECT name || ' · ' || slug INTO v_snapshot FROM app.tenants WHERE id=NEW.tenant_id;
  INSERT INTO app.platform_billing_invoices(source_audit_id,tenant_id,tenant_snapshot,platform_admin_id,plan,amount_piasters,note)
  VALUES(NEW.id,NEW.tenant_id,v_snapshot,NEW.platform_admin_id,NEW.action,v_amount,'تحصيل تلقائي عند التجديد')
  ON CONFLICT(source_audit_id) DO NOTHING RETURNING id INTO v_invoice;
  IF v_invoice IS NOT NULL THEN
    INSERT INTO app.platform_billing_payments(request_id,invoice_id,amount_piasters,note,platform_admin_id)
    VALUES(gen_random_uuid(),v_invoice,v_amount,'مدفوع بالكامل عند تنفيذ التجديد',NEW.platform_admin_id);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app.make_platform_billing_invoice() FROM PUBLIC;
CREATE TRIGGER platform_billing_invoice_on_renewal AFTER INSERT ON app.platform_subscription_audit
FOR EACH ROW EXECUTE FUNCTION app.make_platform_billing_invoice();

CREATE FUNCTION app.platform_billing_summary()
RETURNS TABLE(currency text, invoice_count bigint, unpaid_count bigint, invoiced_piasters numeric, collected_piasters numeric, outstanding_piasters numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH paid AS (SELECT invoice_id,sum(amount_piasters)::numeric AS amount FROM app.platform_billing_payments GROUP BY invoice_id),
  totals AS (SELECT i.amount_piasters::numeric AS due,coalesce(p.amount,0) AS paid
             FROM app.platform_billing_invoices i LEFT JOIN paid p ON p.invoice_id=i.id)
  SELECT 'EGP'::text,count(*)::bigint,count(*) FILTER(WHERE due>paid)::bigint,
         coalesce(sum(due),0),coalesce(sum(paid),0),coalesce(sum(greatest(due-paid,0)),0)
  FROM totals
$$;
REVOKE ALL ON FUNCTION app.platform_billing_summary() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_billing_summary() TO lahza_platform;

CREATE FUNCTION app.platform_billing_client(p_tenant uuid)
RETURNS TABLE(invoice_id uuid,tenant_id uuid,plan text,note text,amount_piasters bigint,paid_piasters numeric,outstanding_piasters numeric,created_at timestamptz,payments jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT i.id,i.tenant_id,i.plan,i.note,i.amount_piasters,coalesce(sum(p.amount_piasters),0)::numeric,
         greatest(i.amount_piasters::numeric-coalesce(sum(p.amount_piasters),0),0),i.created_at,
         coalesce(jsonb_agg(jsonb_build_object('id',p.id,'amount_piasters',p.amount_piasters,'note',p.note,'paid_at',p.paid_at)
           ORDER BY p.paid_at DESC,p.id DESC) FILTER(WHERE p.id IS NOT NULL),'[]'::jsonb)
  FROM app.platform_billing_invoices i LEFT JOIN app.platform_billing_payments p ON p.invoice_id=i.id
  WHERE i.tenant_id=p_tenant GROUP BY i.id ORDER BY i.created_at DESC,i.id DESC
$$;
REVOKE ALL ON FUNCTION app.platform_billing_client(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_billing_client(uuid) TO lahza_platform;

CREATE FUNCTION app.record_platform_billing_payment(p_admin uuid,p_request uuid,p_invoice uuid,p_amount bigint,p_note text)
RETURNS TABLE(payment_id uuid,invoice_id uuid,paid_piasters numeric,outstanding_piasters numeric,reused boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_invoice app.platform_billing_invoices%ROWTYPE; v_paid numeric; v_existing app.platform_billing_payments%ROWTYPE; v_id uuid;
BEGIN
  IF p_admin IS NULL OR p_request IS NULL OR p_invoice IS NULL OR p_amount IS NULL OR p_amount<=0 OR p_note IS NULL OR length(p_note)>500 THEN
    RAISE EXCEPTION 'invalid payment' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.platform_admins WHERE id=p_admin AND active) THEN RAISE EXCEPTION 'invalid administrator' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
  SELECT * INTO v_existing FROM app.platform_billing_payments WHERE request_id=p_request;
  IF FOUND THEN
    IF v_existing.platform_admin_id<>p_admin OR v_existing.invoice_id<>p_invoice OR v_existing.amount_piasters<>p_amount OR v_existing.note<>p_note THEN
      RAISE EXCEPTION 'request conflict' USING ERRCODE='23505';
    END IF;
    v_id:=v_existing.id;
    SELECT coalesce(sum(amount_piasters),0)::numeric INTO v_paid FROM app.platform_billing_payments WHERE invoice_id=p_invoice;
    SELECT * INTO v_invoice FROM app.platform_billing_invoices WHERE id=p_invoice;
    RETURN QUERY SELECT v_id,p_invoice,v_paid,greatest(v_invoice.amount_piasters::numeric-v_paid,0),true; RETURN;
  END IF;
  SELECT * INTO v_invoice FROM app.platform_billing_invoices WHERE id=p_invoice FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice not found' USING ERRCODE='P0002'; END IF;
  SELECT coalesce(sum(amount_piasters),0)::numeric INTO v_paid FROM app.platform_billing_payments WHERE invoice_id=p_invoice;
  IF p_amount::numeric>v_invoice.amount_piasters::numeric-v_paid THEN RAISE EXCEPTION 'payment exceeds balance' USING ERRCODE='22023'; END IF;
  INSERT INTO app.platform_billing_payments(request_id,invoice_id,amount_piasters,note,platform_admin_id)
    VALUES(p_request,p_invoice,p_amount,p_note,p_admin) RETURNING id INTO v_id;
  v_paid:=v_paid+p_amount;
  RETURN QUERY SELECT v_id,p_invoice,v_paid,greatest(v_invoice.amount_piasters::numeric-v_paid,0),false;
END $$;
REVOKE ALL ON FUNCTION app.record_platform_billing_payment(uuid,uuid,uuid,bigint,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.record_platform_billing_payment(uuid,uuid,uuid,bigint,text) TO lahza_platform;

CREATE FUNCTION app.platform_billing_clients_status(p_tenants uuid[])
RETURNS TABLE(tenant_id uuid,invoiced_piasters numeric,collected_piasters numeric,outstanding_piasters numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH paid AS (SELECT invoice_id,sum(amount_piasters)::numeric AS amount FROM app.platform_billing_payments GROUP BY invoice_id)
  SELECT i.tenant_id,sum(i.amount_piasters::numeric),sum(coalesce(p.amount,0)),
         sum(greatest(i.amount_piasters::numeric-coalesce(p.amount,0),0))
  FROM app.platform_billing_invoices i LEFT JOIN paid p ON p.invoice_id=i.id
  WHERE i.tenant_id=ANY(p_tenants) GROUP BY i.tenant_id
$$;
REVOKE ALL ON FUNCTION app.platform_billing_clients_status(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_billing_clients_status(uuid[]) TO lahza_platform;

CREATE FUNCTION app.create_platform_billing_invoice(p_admin uuid,p_request uuid,p_tenant uuid,p_amount bigint,p_note text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_existing app.platform_billing_invoices%ROWTYPE; v_id uuid; v_snapshot text;
BEGIN
  IF p_amount IS NULL OR p_amount<0 OR p_amount>999999999999 OR p_note IS NULL OR length(p_note)>500 THEN
    RAISE EXCEPTION 'invalid invoice' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM app.platform_admins WHERE id=p_admin AND active) THEN RAISE EXCEPTION 'invalid administrator' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM app.tenants WHERE id=p_tenant) THEN RAISE EXCEPTION 'tenant not found' USING ERRCODE='P0002'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
  SELECT * INTO v_existing FROM app.platform_billing_invoices WHERE request_id=p_request;
  IF FOUND THEN
    IF v_existing.tenant_id<>p_tenant OR v_existing.amount_piasters<>p_amount OR v_existing.note<>p_note OR v_existing.platform_admin_id<>p_admin THEN
      RAISE EXCEPTION 'request conflict' USING ERRCODE='23505';
    END IF;
    RETURN v_existing.id;
  END IF;
  SELECT name || ' · ' || slug INTO v_snapshot FROM app.tenants WHERE id=p_tenant;
  INSERT INTO app.platform_billing_invoices(request_id,tenant_id,tenant_snapshot,platform_admin_id,plan,amount_piasters,note)
  VALUES(p_request,p_tenant,v_snapshot,p_admin,'manual',p_amount,p_note) RETURNING id INTO v_id;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION app.create_platform_billing_invoice(uuid,uuid,uuid,bigint,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.create_platform_billing_invoice(uuid,uuid,uuid,bigint,text) TO lahza_platform;
