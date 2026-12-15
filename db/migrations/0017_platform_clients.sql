-- Draft only. Aggregates are exposed to the platform, never orders, payment values or credentials.
-- Existing tenants without an owner account remain visible and are labelled as unlinked.
CREATE FUNCTION app.platform_clients_page(p_offset integer DEFAULT 0)
RETURNS TABLE (
 tenant_id uuid, venue_name text, slug text, venue_status text, venue_created_at timestamptz,
 owner_name text, owner_email text, owner_phone text, owner_joined_at timestamptz,
 trial_ends_at timestamptz, paid_until date, subscription_ends_at timestamptz, table_count bigint, active_staff_count bigint
) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF p_offset IS NULL OR p_offset < 0 OR p_offset > 100000 THEN
   RAISE EXCEPTION 'invalid offset' USING ERRCODE = '22023';
 END IF;
 RETURN QUERY
 SELECT t.id,t.name,t.slug,t.status,t.created_at,o.full_name,o.email,o.phone,o.created_at,
        sub.trial_ends_at,sub.paid_until,COALESCE(sub.subscription_ends_at,GREATEST(sub.trial_ends_at,(sub.paid_until+1)::timestamp AT TIME ZONE 'Africa/Cairo')),
        (SELECT count(*) FROM app.dining_tables dt WHERE dt.tenant_id=t.id),
        (SELECT count(*) FROM app.staff_users su WHERE su.tenant_id=t.id AND su.active)
 FROM app.tenants t
 LEFT JOIN app.owner_venues o ON o.tenant_id=t.id
 LEFT JOIN app.subscriptions sub ON sub.tenant_id=t.id
 ORDER BY t.created_at DESC,t.id DESC LIMIT 51 OFFSET p_offset;
END $$;
REVOKE ALL ON FUNCTION app.platform_clients_page(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_clients_page(integer) TO lahza_platform;
