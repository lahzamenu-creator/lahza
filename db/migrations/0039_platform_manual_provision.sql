-- Admin-only manual customer creation and one-time manager invitations.
-- The invite token is never stored in plaintext; accepted links are consumed atomically.
CREATE TABLE app.platform_manual_clients (
  request_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL UNIQUE REFERENCES app.tenants(id) ON DELETE CASCADE,
  platform_admin_id uuid NOT NULL REFERENCES app.platform_admins(id),
  contact_name text NOT NULL CHECK (char_length(btrim(contact_name)) BETWEEN 2 AND 80),
  contact_phone text NOT NULL CHECK (contact_phone ~ '^\+?[0-9]{7,20}$'),
  business_type text NOT NULL CHECK (business_type IN ('cafe','restaurant','other')),
  city text NOT NULL CHECK (char_length(btrim(city)) BETWEEN 1 AND 60),
  table_count integer NOT NULL CHECK (table_count BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE app.platform_manual_clients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.platform_manual_clients FROM PUBLIC, lahza_app, lahza_platform, lahza_onboarding;

CREATE TABLE app.platform_manual_invites (
  tenant_id uuid PRIMARY KEY REFERENCES app.tenants(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  issued_by uuid NOT NULL REFERENCES app.platform_admins(id),
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  CHECK (expires_at > issued_at),
  CHECK (used_at IS NULL OR used_at >= issued_at)
);
ALTER TABLE app.platform_manual_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.platform_manual_invites FROM PUBLIC, lahza_app, lahza_platform, lahza_onboarding;

CREATE FUNCTION app.platform_create_manual_client(
  p_admin uuid,p_request uuid,p_slug text,p_venue_name text,p_contact_name text,p_contact_phone text,
  p_business_type text,p_city text,p_table_count integer,p_manager_hash text,p_cashier_hash text,p_kitchen_hash text,p_invite_hash text,p_expiry_hours integer
) RETURNS TABLE(tenant_id uuid,reused boolean,expires_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_tenant uuid; v_reused boolean:=false; v_expiry timestamptz;
BEGIN
  IF p_admin IS NULL OR p_request IS NULL OR p_slug IS NULL OR p_venue_name IS NULL OR
     p_contact_name IS NULL OR p_contact_phone IS NULL OR p_business_type IS NULL OR p_city IS NULL OR
     p_table_count IS NULL OR p_manager_hash IS NULL OR p_manager_hash NOT LIKE 'scrypt$%' OR p_cashier_hash IS NULL OR p_cashier_hash NOT LIKE 'scrypt$%' OR p_kitchen_hash IS NULL OR p_kitchen_hash NOT LIKE 'scrypt$%' OR p_invite_hash IS NULL OR p_invite_hash !~ '^[0-9a-f]{64}$' OR p_expiry_hours IS NULL OR p_expiry_hours NOT IN (1,24) THEN
    RAISE EXCEPTION 'invalid manual client data' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM app.platform_admins WHERE id=p_admin AND active) THEN
    RAISE EXCEPTION 'invalid administrator' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
  SELECT m.tenant_id INTO v_tenant FROM app.platform_manual_clients m WHERE m.request_id=p_request;
  IF FOUND THEN
    IF NOT EXISTS(SELECT 1 FROM app.platform_manual_clients m WHERE m.request_id=p_request AND m.platform_admin_id=p_admin
      AND m.contact_name=p_contact_name AND m.contact_phone=p_contact_phone AND m.business_type=p_business_type
      AND m.city=p_city AND m.table_count=p_table_count AND EXISTS(SELECT 1 FROM app.tenants t WHERE t.id=m.tenant_id AND t.slug=p_slug AND t.name=p_venue_name)) THEN
      RAISE EXCEPTION 'manual provision request conflict' USING ERRCODE='23505';
    END IF;
    v_reused:=true;
  ELSE
    v_tenant:=app.create_tenant(p_slug,p_venue_name,p_table_count,'manager',p_contact_name,p_manager_hash,'#1F2937','#F59E0B');
    PERFORM set_config('app.tenant_id',v_tenant::text,true);
    -- app.create_tenant creates the manager row with the undisclosed random hash.
    -- Seed cashier and kitchen logins with undisclosed hashes; manager sets their PINs in the team screen.
    INSERT INTO app.staff_users(tenant_id,role,display_name,login,secret_hash,must_change_secret) VALUES
      (v_tenant,'cashier','الكاشير','cashier',p_cashier_hash,true),
      (v_tenant,'kitchen','المطبخ','kitchen',p_kitchen_hash,true);
    -- Only invitation acceptance replaces manager's secret and clears must_change_secret.
    UPDATE app.subscriptions SET trial_started_at=now(),trial_ends_at=now()+interval '14 days',subscription_ends_at=now()+interval '14 days'
      WHERE tenant_id=v_tenant;
    PERFORM set_config('app.tenant_id','',true);
    INSERT INTO app.platform_manual_clients(request_id,tenant_id,platform_admin_id,contact_name,contact_phone,business_type,city,table_count)
      VALUES(p_request,v_tenant,p_admin,p_contact_name,p_contact_phone,p_business_type,p_city,p_table_count);
    INSERT INTO app.platform_admin_audit(platform_admin_id,action,details)
      VALUES(p_admin,'manual_client_create',jsonb_build_object('slug',p_slug,'venue_name',p_venue_name,'request_id',p_request));
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_tenant::text,0));
  v_expiry:=now()+make_interval(hours=>p_expiry_hours);
  INSERT INTO app.platform_manual_invites(tenant_id,token_hash,issued_by,issued_at,expires_at,used_at)
    VALUES(v_tenant,p_invite_hash,p_admin,now(),v_expiry,NULL)
    ON CONFLICT (tenant_id) DO UPDATE SET token_hash=EXCLUDED.token_hash,issued_by=EXCLUDED.issued_by,
      issued_at=EXCLUDED.issued_at,expires_at=EXCLUDED.expires_at,used_at=NULL;
  INSERT INTO app.platform_admin_audit(platform_admin_id,action,details)
    VALUES(p_admin,'manual_invite_issue',jsonb_build_object('slug',p_slug,'request_id',p_request,'expires_at',v_expiry,'reissued',v_reused));
  RETURN QUERY SELECT v_tenant,v_reused,v_expiry;
END $$;
REVOKE ALL ON FUNCTION app.platform_create_manual_client(uuid,uuid,text,text,text,text,text,text,integer,text,text,text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_create_manual_client(uuid,uuid,text,text,text,text,text,text,integer,text,text,text,text,integer) TO lahza_platform;

CREATE FUNCTION app.platform_issue_manual_invite(p_admin uuid,p_tenant uuid,p_invite_hash text,p_expiry_hours integer)
RETURNS TABLE(expires_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_expiry timestamptz;
BEGIN
  IF p_admin IS NULL OR p_tenant IS NULL OR p_invite_hash IS NULL OR p_invite_hash !~ '^[0-9a-f]{64}$' OR p_expiry_hours IS NULL OR p_expiry_hours NOT IN (1,24) THEN
    RAISE EXCEPTION 'invalid invite data' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM app.platform_admins WHERE id=p_admin AND active) THEN
    RAISE EXCEPTION 'invalid administrator' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM app.platform_manual_clients WHERE tenant_id=p_tenant)
     OR NOT EXISTS(SELECT 1 FROM app.staff_users WHERE tenant_id=p_tenant AND role='manager' AND login='manager' AND active) THEN
    RAISE EXCEPTION 'manual client missing' USING ERRCODE='P0002';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_tenant::text,0));
  v_expiry:=now()+make_interval(hours=>p_expiry_hours);
  INSERT INTO app.platform_manual_invites(tenant_id,token_hash,issued_by,issued_at,expires_at,used_at)
    VALUES(p_tenant,p_invite_hash,p_admin,now(),v_expiry,NULL)
    ON CONFLICT (tenant_id) DO UPDATE SET token_hash=EXCLUDED.token_hash,issued_by=EXCLUDED.issued_by,
      issued_at=EXCLUDED.issued_at,expires_at=EXCLUDED.expires_at,used_at=NULL;
  INSERT INTO app.platform_admin_audit(platform_admin_id,action,details)
    VALUES(p_admin,'manual_invite_reissue',jsonb_build_object('tenant_id',p_tenant,'expires_at',v_expiry));
  RETURN QUERY SELECT v_expiry;
END $$;
REVOKE ALL ON FUNCTION app.platform_issue_manual_invite(uuid,uuid,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_issue_manual_invite(uuid,uuid,text,integer) TO lahza_platform;

CREATE FUNCTION app.platform_accept_manual_invite(p_invite_hash text,p_manager_hash text)
RETURNS TABLE(slug text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_tenant uuid; v_staff uuid; v_slug text;
BEGIN
  IF p_invite_hash IS NULL OR p_invite_hash !~ '^[0-9a-f]{64}$' OR p_manager_hash IS NULL OR p_manager_hash NOT LIKE 'scrypt$%' THEN
    RAISE EXCEPTION 'invalid invite' USING ERRCODE='22023';
  END IF;
  SELECT i.tenant_id INTO v_tenant FROM app.platform_manual_invites i
    WHERE i.token_hash=p_invite_hash AND i.used_at IS NULL AND i.expires_at>now() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invite expired or used' USING ERRCODE='P0002'; END IF;
  SELECT s.id INTO v_staff FROM app.staff_users s WHERE s.tenant_id=v_tenant AND s.role='manager' AND s.login='manager' AND s.active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'manager missing' USING ERRCODE='P0002'; END IF;
  UPDATE app.staff_users SET secret_hash=p_manager_hash,must_change_secret=false WHERE id=v_staff;
  UPDATE app.platform_manual_invites SET used_at=now() WHERE tenant_id=v_tenant;
  SELECT t.slug INTO v_slug FROM app.tenants t WHERE t.id=v_tenant;
  PERFORM set_config('app.tenant_id',v_tenant::text,true);
  INSERT INTO app.audit_log(tenant_id,staff_id,action,entity,entity_id,details)
    VALUES(v_tenant,v_staff,'manager.invite_accepted','staff',v_staff,'{}'::jsonb);
  PERFORM set_config('app.tenant_id','',true);
  RETURN QUERY SELECT v_slug;
END $$;
REVOKE ALL ON FUNCTION app.platform_accept_manual_invite(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_accept_manual_invite(text,text) TO lahza_platform;

CREATE FUNCTION app.platform_manual_client_contacts(p_tenants uuid[])
RETURNS TABLE(tenant_id uuid,contact_name text,contact_phone text,business_type text,city text,manual_created boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT m.tenant_id,m.contact_name,m.contact_phone,m.business_type,m.city,true
  FROM app.platform_manual_clients m WHERE m.tenant_id=ANY(p_tenants)
$$;
REVOKE ALL ON FUNCTION app.platform_manual_client_contacts(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_manual_client_contacts(uuid[]) TO lahza_platform;
