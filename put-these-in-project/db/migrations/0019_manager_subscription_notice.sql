-- Draft only: expose the current venue's expiry, not subscription notes or other venues.
-- Depends on 0015. Application supplies the tenant context after staff authentication.
CREATE FUNCTION app.manager_subscription_end()
RETURNS TABLE (ends_at timestamptz, checked_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(s.subscription_ends_at,GREATEST(s.trial_ends_at,(s.paid_until+1)::timestamp AT TIME ZONE 'Africa/Cairo')),now()
  FROM app.subscriptions s
  WHERE app.current_tenant() IS NOT NULL AND s.tenant_id=app.current_tenant()
$$;
REVOKE ALL ON FUNCTION app.manager_subscription_end() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.manager_subscription_end() TO lahza_app;
