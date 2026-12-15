-- Draft: verified-email registrations whose venue creation has started but not completed.
-- Never insert until the server has verified the owner's token with Supabase.
CREATE TABLE app.owner_signup_progress (
  owner_id uuid PRIMARY KEY,
  email text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254),
  full_name text NOT NULL CHECK (char_length(btrim(full_name)) BETWEEN 2 AND 60),
  phone text NOT NULL CHECK (phone ~ '^\+?[0-9]{7,20}$'),
  first_verified_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE app.owner_signup_progress ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.owner_signup_progress FROM PUBLIC, lahza_app, lahza_platform, lahza_onboarding;

-- Only trusted backend can supply the externally verified owner id and email.
CREATE FUNCTION app.record_verified_signup(p_owner uuid,p_email text,p_name text,p_phone text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_owner IS NULL OR p_email IS NULL OR p_name IS NULL OR p_phone IS NULL OR
     char_length(p_email) NOT BETWEEN 3 AND 254 OR char_length(btrim(p_name)) NOT BETWEEN 2 AND 60 OR
     p_phone !~ '^\+?[0-9]{7,20}$' THEN
    RAISE EXCEPTION 'invalid verified signup' USING ERRCODE='22023';
  END IF;
  INSERT INTO app.owner_signup_progress(owner_id,email,full_name,phone)
  VALUES(p_owner,p_email,btrim(p_name),p_phone)
  ON CONFLICT(owner_id) DO UPDATE SET email=excluded.email,full_name=excluded.full_name,
    phone=excluded.phone,updated_at=now();
END $$;
REVOKE ALL ON FUNCTION app.record_verified_signup(uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.record_verified_signup(uuid,text,text,text) TO lahza_onboarding;

-- Remove redundant progress in the same transaction as successful venue creation.
CREATE FUNCTION app.clear_completed_signup(p_owner uuid)
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  DELETE FROM app.owner_signup_progress p WHERE p.owner_id=p_owner
    AND EXISTS (SELECT 1 FROM app.owner_venues v WHERE v.owner_id=p_owner)
$$;
REVOKE ALL ON FUNCTION app.clear_completed_signup(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.clear_completed_signup(uuid) TO lahza_onboarding;

-- No venue, credential, order, or payment details; successful provisioning excludes the row
-- even if the client lost the success response. Separate pagination from existing clients.
CREATE FUNCTION app.platform_incomplete_signups(p_offset integer DEFAULT 0)
RETURNS TABLE (owner_name text,owner_email text,owner_phone text,first_verified_at timestamptz,updated_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_offset IS NULL OR p_offset < 0 OR p_offset > 100000 THEN
    RAISE EXCEPTION 'invalid offset' USING ERRCODE='22023';
  END IF;
  RETURN QUERY SELECT p.full_name,p.email,p.phone,p.first_verified_at,p.updated_at
    FROM app.owner_signup_progress p
    WHERE NOT EXISTS (SELECT 1 FROM app.owner_venues v WHERE v.owner_id=p.owner_id)
    ORDER BY p.first_verified_at DESC,p.owner_id DESC LIMIT 51 OFFSET p_offset;
END $$;
REVOKE ALL ON FUNCTION app.platform_incomplete_signups(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_incomplete_signups(integer) TO lahza_platform;
