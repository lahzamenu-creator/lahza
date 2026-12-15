-- Draft only: dependent on 0015; do not apply before security and concurrency tests.
ALTER TABLE app.owner_venues ADD COLUMN manager_reset_at timestamptz;

-- Only callable by the dedicated server after recent OTP verification.
-- Old sessions become invalid when the stored hash changes. No plaintext is stored.
CREATE FUNCTION app.reset_owner_manager(p_owner uuid, p_manager_hash text)
RETURNS TABLE (venue_slug text) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_tenant uuid; v_last timestamptz; v_slug text; v_changed int;
BEGIN
  IF p_owner IS NULL OR p_manager_hash IS NULL OR p_manager_hash NOT LIKE 'scrypt$%' THEN
    RAISE EXCEPTION 'invalid data' USING ERRCODE = '22023';
  END IF;
  SELECT o.tenant_id,o.manager_reset_at INTO v_tenant,v_last
  FROM app.owner_venues o WHERE o.owner_id=p_owner FOR UPDATE;
  IF v_tenant IS NULL THEN RAISE EXCEPTION 'owner venue missing' USING ERRCODE = 'P0002'; END IF;
  IF v_last IS NOT NULL AND v_last > now() - interval '60 seconds' THEN
    RAISE EXCEPTION 'reset cooldown' USING ERRCODE = 'P0001';
  END IF;
  SELECT t.slug INTO v_slug FROM app.tenants t WHERE t.id=v_tenant;
  IF v_slug IS NULL THEN RAISE EXCEPTION 'venue missing' USING ERRCODE = 'P0002'; END IF;
  PERFORM set_config('app.tenant_id',v_tenant::text,true);
  UPDATE app.staff_users SET secret_hash=p_manager_hash,must_change_secret=true
    WHERE tenant_id=v_tenant AND role='manager' AND login='manager' AND active;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 1 THEN RAISE EXCEPTION 'manager unavailable' USING ERRCODE = 'P0002'; END IF;
  UPDATE app.owner_venues SET manager_reset_at=now() WHERE owner_id=p_owner;
  PERFORM set_config('app.tenant_id','',true);
  RETURN QUERY SELECT v_slug;
END $$;
REVOKE ALL ON FUNCTION app.reset_owner_manager(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reset_owner_manager(uuid,text) TO lahza_onboarding;
