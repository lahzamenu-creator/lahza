-- Draft only; depends on 0015 and 0017. Explicit manual actions, never automatic suspension.
ALTER TABLE app.tenants ADD COLUMN status_before_suspension text CHECK (status_before_suspension IN ('trial','active'));
CREATE TABLE app.platform_subscription_audit (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_id uuid NOT NULL UNIQUE,
 platform_admin_id uuid NOT NULL REFERENCES app.platform_admins(id),
 tenant_id uuid NOT NULL REFERENCES app.tenants(id), action text NOT NULL,
 added_days integer, old_status text NOT NULL, new_status text NOT NULL,
 old_end timestamptz, new_end timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE app.platform_subscription_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.platform_subscription_audit FROM PUBLIC, lahza_app, lahza_platform, lahza_onboarding;

-- Call only from authenticated platform server. Request id makes retries safe.
CREATE FUNCTION app.apply_subscription_action(p_admin uuid,p_tenant uuid,p_request uuid,p_action text,p_days integer)
RETURNS TABLE (venue_status text, subscription_end timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_status text; v_before text; v_trial timestamptz; v_end timestamptz; v_paid date; v_new_status text; v_new_end timestamptz; v_existing app.platform_subscription_audit%ROWTYPE; v_now timestamptz:=now();
BEGIN
  IF p_admin IS NULL OR p_tenant IS NULL OR p_request IS NULL OR p_action IS NULL OR p_action NOT IN ('renew_3_months','renew_12_months','add_days','suspend','reactivate') THEN
    RAISE EXCEPTION 'invalid action' USING ERRCODE='22023';
  END IF;
  IF p_action='add_days' THEN
    IF p_days IS NULL OR p_days < 1 OR p_days > 3650 THEN RAISE EXCEPTION 'invalid days' USING ERRCODE='22023'; END IF;
  ELSIF p_days IS NOT NULL THEN RAISE EXCEPTION 'days not allowed' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.platform_admins pa WHERE pa.id=p_admin AND pa.active) THEN
    RAISE EXCEPTION 'invalid administrator' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
  SELECT * INTO v_existing FROM app.platform_subscription_audit WHERE request_id=p_request;
  IF FOUND THEN
    IF v_existing.platform_admin_id<>p_admin OR v_existing.tenant_id<>p_tenant OR v_existing.action<>p_action OR v_existing.added_days IS DISTINCT FROM p_days THEN
      RAISE EXCEPTION 'request conflict' USING ERRCODE='23505';
    END IF;
    RETURN QUERY SELECT v_existing.new_status,v_existing.new_end;
    RETURN;
  END IF;
  SELECT t.status,t.status_before_suspension,s.trial_ends_at,s.subscription_ends_at,s.paid_until
    INTO v_status,v_before,v_trial,v_end,v_paid
    FROM app.tenants t JOIN app.subscriptions s ON s.tenant_id=t.id
    WHERE t.id=p_tenant FOR UPDATE OF t,s;
  IF v_status IS NULL THEN RAISE EXCEPTION 'tenant not found' USING ERRCODE='P0002'; END IF;
  v_end:=COALESCE(v_end,GREATEST(v_trial,(v_paid+1)::timestamp AT TIME ZONE 'Africa/Cairo'));
  v_new_status:=v_status; v_new_end:=v_end;
  IF p_action IN ('renew_3_months','renew_12_months','add_days') THEN
    v_new_end:=GREATEST(v_now,COALESCE(v_end,v_now));
    IF p_action='add_days' THEN
      v_new_end:=v_new_end+make_interval(hours=>p_days*24);
    ELSIF p_action='renew_3_months' THEN
      v_new_end:=((v_new_end AT TIME ZONE 'Africa/Cairo')+interval '3 months') AT TIME ZONE 'Africa/Cairo';
    ELSE
      v_new_end:=((v_new_end AT TIME ZONE 'Africa/Cairo')+interval '12 months') AT TIME ZONE 'Africa/Cairo';
    END IF;
    UPDATE app.subscriptions SET subscription_ends_at=v_new_end,paid_until=(v_new_end AT TIME ZONE 'Africa/Cairo')::date,updated_at=v_now WHERE tenant_id=p_tenant;
    IF v_status='suspended' THEN UPDATE app.tenants SET status_before_suspension='active' WHERE id=p_tenant;
    ELSE v_new_status:='active'; UPDATE app.tenants SET status='active' WHERE id=p_tenant; END IF;
  ELSIF p_action='suspend' THEN
    IF v_status<>'suspended' THEN
      v_new_status:='suspended'; UPDATE app.tenants SET status='suspended',status_before_suspension=v_status WHERE id=p_tenant;
    END IF;
  ELSE
    IF v_status='suspended' THEN
      v_new_status:=COALESCE(v_before,CASE WHEN v_trial IS NOT NULL AND v_paid IS NULL THEN 'trial' ELSE 'active' END);
      UPDATE app.tenants SET status=v_new_status,status_before_suspension=NULL WHERE id=p_tenant;
    END IF;
  END IF;
  INSERT INTO app.platform_subscription_audit(request_id,platform_admin_id,tenant_id,action,added_days,old_status,new_status,old_end,new_end)
    VALUES(p_request,p_admin,p_tenant,p_action,p_days,v_status,v_new_status,v_end,v_new_end);
  RETURN QUERY SELECT v_new_status,v_new_end;
END $$;
REVOKE ALL ON FUNCTION app.apply_subscription_action(uuid,uuid,uuid,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.apply_subscription_action(uuid,uuid,uuid,text,integer) TO lahza_platform;
