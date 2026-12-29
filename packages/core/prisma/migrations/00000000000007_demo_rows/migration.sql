-- The switch also covers the rows of the demo championship themselves, so an old link or id shows nothing to people who may not see demo data.
-- Definer functions: a plain subquery would be filtered by the very rule it serves.
CREATE FUNCTION demo_cups() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT coalesce(array_agg(id), '{}') FROM championships WHERE org_id = app_org() AND demo $$;
CREATE FUNCTION demo_places() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT coalesce(array_agg(id), '{}') FROM centres WHERE org_id = app_org() AND demo $$;
REVOKE ALL ON FUNCTION demo_cups(), demo_places() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION demo_cups(), demo_places() TO portal_app;
DROP POLICY demo_only ON registrations; DROP POLICY demo_only ON students;
-- (SELECT ...) runs once per query, not once per row
CREATE POLICY demo_switch ON registrations AS RESTRICTIVE USING (CASE (SELECT app_demo()) WHEN 'on' THEN true WHEN 'only' THEN championship_id = ANY ((SELECT demo_cups())::uuid[]) ELSE championship_id <> ALL ((SELECT demo_cups())::uuid[]) END);
CREATE POLICY demo_switch ON results AS RESTRICTIVE USING (CASE (SELECT app_demo()) WHEN 'on' THEN true WHEN 'only' THEN championship_id = ANY ((SELECT demo_cups())::uuid[]) ELSE championship_id <> ALL ((SELECT demo_cups())::uuid[]) END);
CREATE POLICY demo_switch ON levels AS RESTRICTIVE USING (CASE (SELECT app_demo()) WHEN 'on' THEN true WHEN 'only' THEN championship_id = ANY ((SELECT demo_cups())::uuid[]) ELSE championship_id <> ALL ((SELECT demo_cups())::uuid[]) END);
CREATE POLICY demo_switch ON students AS RESTRICTIVE USING (CASE (SELECT app_demo()) WHEN 'on' THEN true WHEN 'only' THEN home_centre_id = ANY ((SELECT demo_places())::uuid[]) ELSE home_centre_id <> ALL ((SELECT demo_places())::uuid[]) END);
