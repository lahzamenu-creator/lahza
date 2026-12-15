-- Draft only. Resolve one verified owner's venue. Caller must authenticate owner on the server.
CREATE FUNCTION app.owner_venue_lookup(p_owner uuid)
RETURNS TABLE (slug text, venue_status text, owner_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT t.slug,t.status,o.full_name FROM app.owner_venues o JOIN app.tenants t ON t.id=o.tenant_id WHERE o.owner_id=p_owner
$$;
REVOKE ALL ON FUNCTION app.owner_venue_lookup(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.owner_venue_lookup(uuid) TO lahza_onboarding;
