-- Draft only. Shared fixed-window limits. Contains HMAC digests, never raw IPs.
-- A restricted non-superuser owner with RLS policies is required before deployment.
CREATE TABLE app.public_request_limits (
  key_hash text PRIMARY KEY CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  attempts integer NOT NULL CHECK (attempts BETWEEN 1 AND 10000),
  window_ends_at timestamptz NOT NULL
);
CREATE INDEX public_request_limits_expiry_idx ON app.public_request_limits(window_ends_at);
ALTER TABLE app.public_request_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.public_request_limits FROM PUBLIC, lahza_app, lahza_platform, lahza_onboarding;
CREATE FUNCTION app.reserve_public_request(p_key text,p_limit integer,p_seconds integer)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v integer; ts timestamptz:=clock_timestamp();
BEGIN
 IF p_key IS NULL OR p_key !~ '^[0-9a-f]{64}$' OR p_limit IS NULL OR p_seconds IS NULL OR p_limit NOT BETWEEN 1 AND 10000 OR p_seconds NOT BETWEEN 1 AND 3600 THEN
   RAISE EXCEPTION 'invalid rate limit input' USING ERRCODE='22023';
 END IF;
 INSERT INTO app.public_request_limits AS l(key_hash,attempts,window_ends_at)
 VALUES (p_key,1,ts+make_interval(secs=>p_seconds))
 ON CONFLICT(key_hash) DO UPDATE SET
   attempts=CASE WHEN l.window_ends_at<=ts THEN 1 ELSE l.attempts+1 END,
   window_ends_at=CASE WHEN l.window_ends_at<=ts THEN ts+make_interval(secs=>p_seconds) ELSE l.window_ends_at END
 WHERE l.window_ends_at<=ts OR l.attempts<p_limit
 RETURNING attempts INTO v;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION app.reserve_public_request(text,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reserve_public_request(text,integer,integer) TO lahza_app;
-- Maintenance must be scheduled by an administrative role. Never by a public API.
-- DELETE FROM app.public_request_limits WHERE window_ends_at < now() - interval '1 hour';
