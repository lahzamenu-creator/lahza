-- Draft migration: do not apply to production before database/RLS/concurrency tests.
-- A dedicated trusted server connection is required. Never grant this role to browser clients.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='lahza_onboarding') THEN
    CREATE ROLE lahza_onboarding NOLOGIN NOINHERIT NOBYPASSRLS;
  END IF;
END $$;
GRANT USAGE ON SCHEMA app TO lahza_onboarding;

CREATE TABLE app.owner_venues (
  owner_id uuid PRIMARY KEY,
  email text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254),
  full_name text NOT NULL CHECK (char_length(btrim(full_name)) BETWEEN 2 AND 80),
  phone text NOT NULL CHECK (phone ~ '^\+?[0-9]{7,20}$'),
  tenant_id uuid NOT NULL UNIQUE REFERENCES app.tenants(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX owner_venues_email ON app.owner_venues (lower(email));
ALTER TABLE app.owner_venues ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.owner_venues FROM PUBLIC, lahza_app, lahza_platform, lahza_onboarding;

-- Existing subscriptions remain unchanged. This column does not suspend or renew accounts.
ALTER TABLE app.subscriptions ADD COLUMN trial_started_at timestamptz;
ALTER TABLE app.subscriptions ADD COLUMN trial_ends_at timestamptz;
ALTER TABLE app.subscriptions ADD COLUMN subscription_ends_at timestamptz;
ALTER TABLE app.subscriptions ADD CONSTRAINT trial_dates_valid CHECK (
  (trial_started_at IS NULL AND trial_ends_at IS NULL) OR
  (trial_started_at IS NOT NULL AND trial_ends_at IS NOT NULL AND trial_ends_at = trial_started_at + interval '336 hours')
);

-- Callable only by the dedicated server role after verification against Supabase Auth.
-- Plaintext credentials are never supplied to or stored in this function.
CREATE FUNCTION app.provision_owner_venue(
  p_owner uuid, p_email text, p_full_name text, p_phone text, p_slug text,
  p_venue_name text, p_manager_hash text, p_cashier_hash text, p_kitchen_hash text
) RETURNS TABLE (venue_id uuid, trial_end timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid; v_start timestamptz := now();
BEGIN
  IF p_owner IS NULL OR p_email IS NULL OR p_full_name IS NULL OR p_phone IS NULL OR
     p_slug IS NULL OR p_venue_name IS NULL OR p_manager_hash IS NULL OR p_cashier_hash IS NULL OR p_kitchen_hash IS NULL OR
     p_manager_hash NOT LIKE 'scrypt$%' OR p_cashier_hash NOT LIKE 'scrypt$%' OR p_kitchen_hash NOT LIKE 'scrypt$%' THEN
    RAISE EXCEPTION 'invalid onboarding data' USING ERRCODE = '22023';
  END IF;
  INSERT INTO app.tenants (slug,name,status,created_at) VALUES (p_slug,p_venue_name,'trial',v_start) RETURNING id INTO v_id;
  PERFORM set_config('app.tenant_id',v_id::text,true);
  INSERT INTO app.tenant_settings (tenant_id,table_ordering,counter_ordering) VALUES (v_id,true,true);
  INSERT INTO app.subscriptions (tenant_id,trial_started_at,trial_ends_at,subscription_ends_at) VALUES (v_id,v_start,v_start+interval '336 hours',v_start+interval '336 hours');
  INSERT INTO app.staff_users (tenant_id,role,display_name,login,secret_hash,must_change_secret) VALUES
    (v_id,'manager','المدير','manager',p_manager_hash,true),
    (v_id,'cashier','الكاشير','cashier',p_cashier_hash,true),
    (v_id,'kitchen','المطبخ','kitchen',p_kitchen_hash,true);
  INSERT INTO app.owner_venues (owner_id,email,full_name,phone,tenant_id) VALUES (p_owner,p_email,p_full_name,p_phone,v_id);
  PERFORM set_config('app.tenant_id','',true);
  RETURN QUERY SELECT v_id,v_start+interval '336 hours';
END $$;
REVOKE ALL ON FUNCTION app.provision_owner_venue(uuid,text,text,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.provision_owner_venue(uuid,text,text,text,text,text,text,text,text) TO lahza_onboarding;
