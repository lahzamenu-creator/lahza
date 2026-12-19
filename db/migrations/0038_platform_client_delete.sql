-- Permanent platform-admin deletion of a venue and its application data.
-- Financial/subscription audit history is detached from the live tenant but retained.
ALTER TABLE app.platform_subscription_audit ADD COLUMN tenant_snapshot text;
UPDATE app.platform_subscription_audit a
SET tenant_snapshot=coalesce(t.name,'مكان محذوف') || ' · ' || coalesce(t.slug,'')
FROM app.tenants t WHERE t.id=a.tenant_id;
ALTER TABLE app.platform_subscription_audit ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE app.platform_subscription_audit DROP CONSTRAINT platform_subscription_audit_tenant_id_fkey;
ALTER TABLE app.platform_subscription_audit ADD CONSTRAINT platform_subscription_audit_tenant_id_fkey
  FOREIGN KEY (tenant_id) REFERENCES app.tenants(id) ON DELETE SET NULL;

CREATE FUNCTION app.platform_delete_client(p_admin uuid,p_tenant uuid,p_confirm_slug text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_name text; v_slug text; v_owner uuid;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM app.platform_admins WHERE id=p_admin AND active) THEN
    RAISE EXCEPTION 'invalid administrator' USING ERRCODE='42501';
  END IF;
  SELECT t.name,t.slug,o.owner_id INTO v_name,v_slug,v_owner
  FROM app.tenants t LEFT JOIN app.owner_venues o ON o.tenant_id=t.id
  WHERE t.id=p_tenant FOR UPDATE OF t;
  IF NOT FOUND THEN RAISE EXCEPTION 'tenant not found' USING ERRCODE='P0002'; END IF;
  IF p_confirm_slug IS NULL OR p_confirm_slug<>v_slug THEN RAISE EXCEPTION 'confirmation mismatch' USING ERRCODE='22023'; END IF;

  UPDATE app.platform_subscription_audit SET tenant_snapshot=coalesce(tenant_snapshot,v_name || ' · ' || v_slug),tenant_id=NULL
    WHERE tenant_id=p_tenant;
  UPDATE app.platform_billing_invoices SET tenant_snapshot=coalesce(tenant_snapshot,v_name || ' · ' || v_slug),tenant_id=NULL
    WHERE tenant_id=p_tenant;
  IF v_owner IS NOT NULL THEN DELETE FROM app.owner_signup_progress WHERE owner_id=v_owner; END IF;
  INSERT INTO app.platform_admin_audit(platform_admin_id,action,details)
    VALUES(p_admin,'client_permanent_delete',jsonb_build_object('venue_name',v_name,'slug',v_slug));
  DELETE FROM app.tenants WHERE id=p_tenant;
END $$;
REVOKE ALL ON FUNCTION app.platform_delete_client(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_delete_client(uuid,uuid,text) TO lahza_platform;
