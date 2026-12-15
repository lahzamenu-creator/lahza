-- Draft only. Per-owner durable limits across API workers. No OTPs, emails, or IPs are stored.
CREATE TABLE app.owner_recovery_limits (
 owner_id uuid NOT NULL REFERENCES app.owner_venues(owner_id) ON DELETE CASCADE,
 kind text NOT NULL CHECK (kind IN ('send','verify')),
 attempts integer NOT NULL CHECK (attempts > 0),
 window_ends_at timestamptz NOT NULL,
 PRIMARY KEY(owner_id,kind)
);
ALTER TABLE app.owner_recovery_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.owner_recovery_limits FROM PUBLIC,lahza_app,lahza_platform,lahza_onboarding;

-- Server must verify the bearer token before calling. A committed reservation is charged
-- even if the external provider fails, and concurrent reservations serialize by row.
CREATE FUNCTION app.reserve_owner_recovery_attempt(p_owner uuid,p_kind text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_limit integer; v_count integer; v_now timestamptz:=clock_timestamp();
BEGIN
 IF p_owner IS NULL OR p_kind IS NULL OR p_kind NOT IN ('send','verify') THEN
   RAISE EXCEPTION 'invalid recovery limit input' USING ERRCODE='22023';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM app.owner_venues o WHERE o.owner_id=p_owner) THEN
   RAISE EXCEPTION 'owner venue missing' USING ERRCODE='P0002';
 END IF;
 v_limit:=CASE WHEN p_kind='send' THEN 3 ELSE 5 END;
 INSERT INTO app.owner_recovery_limits AS lim(owner_id,kind,attempts,window_ends_at)
 VALUES(p_owner,p_kind,1,v_now+interval '15 minutes')
 ON CONFLICT(owner_id,kind) DO UPDATE SET
   attempts=CASE WHEN lim.window_ends_at<=v_now THEN 1 ELSE lim.attempts+1 END,
   window_ends_at=CASE WHEN lim.window_ends_at<=v_now THEN v_now+interval '15 minutes' ELSE lim.window_ends_at END
 WHERE lim.window_ends_at<=v_now OR lim.attempts<v_limit
 RETURNING attempts INTO v_count;
 IF NOT FOUND THEN RAISE EXCEPTION 'recovery rate limit' USING ERRCODE='P0001'; END IF;
END $$;
REVOKE ALL ON FUNCTION app.reserve_owner_recovery_attempt(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reserve_owner_recovery_attempt(uuid,text) TO lahza_onboarding;
