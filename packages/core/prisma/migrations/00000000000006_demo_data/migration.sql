-- Demo data: one made-up championship and centre per company. The organiser or a super admin switches it on or off for the company.
-- app.demo is set per transaction from organisations.show_demo, and only for the organiser and super admins. Off is the default, so forgotten code hides demo data rather than showing it.
ALTER TABLE championships ADD COLUMN demo boolean NOT NULL DEFAULT false;
ALTER TABLE centres ADD COLUMN demo boolean NOT NULL DEFAULT false;
ALTER TABLE organisations ADD COLUMN show_demo boolean NOT NULL DEFAULT false;
-- a practice examiner: works only while demo data is on, and sees nothing else
ALTER TABLE memberships ADD COLUMN demo boolean NOT NULL DEFAULT false, ADD CONSTRAINT demo_examiner CHECK (NOT demo OR role = 'examiner');
CREATE UNIQUE INDEX one_demo_championship ON championships (org_id) WHERE demo AND deleted_at IS NULL;
CREATE UNIQUE INDEX one_demo_centre ON centres (org_id) WHERE demo;

-- '' demo data hidden, 'on' shown beside the real data, 'only' nothing but demo data
CREATE FUNCTION app_demo() RETURNS text LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('app.demo', true), '') $$;
CREATE POLICY demo_switch ON championships AS RESTRICTIVE FOR SELECT USING (CASE app_demo() WHEN 'on' THEN true WHEN 'only' THEN demo ELSE NOT demo END);
CREATE POLICY demo_switch ON centres AS RESTRICTIVE FOR SELECT USING (CASE app_demo() WHEN 'on' THEN true WHEN 'only' THEN demo ELSE NOT demo END);
CREATE POLICY demo_only ON registrations AS RESTRICTIVE USING (app_demo() <> 'only' OR championship_id IN (SELECT h.id FROM championships h WHERE h.demo));
CREATE POLICY demo_only ON students AS RESTRICTIVE USING (app_demo() <> 'only' OR home_centre_id IN (SELECT c.id FROM centres c WHERE c.demo));

-- a real student put in the demo centre would vanish with the switch, so that is refused
CREATE FUNCTION demo_stays_apart() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$ BEGIN
  IF EXISTS (SELECT 1 FROM centres c WHERE c.id = NEW.centre_id AND c.demo) AND NOT EXISTS (SELECT 1 FROM championships h WHERE h.id = NEW.championship_id AND h.demo) THEN
    RAISE EXCEPTION 'demo centre is only for the demo championship'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER demo_stays_apart BEFORE INSERT OR UPDATE OF centre_id, championship_id ON registrations FOR EACH ROW EXECUTE FUNCTION demo_stays_apart();

-- levels of the demo championship, or all the others, so that a plugged module can hide papers the same way
CREATE FUNCTION demo_levels(p_demo boolean) RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT l.id FROM levels l JOIN championships h ON h.id = l.championship_id WHERE h.org_id = app_org() AND h.demo = p_demo $$;
REVOKE ALL ON FUNCTION demo_stays_apart(), demo_levels(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION demo_levels(boolean) TO portal_app;

-- notices about real students never reach the practice examiner
CREATE OR REPLACE FUNCTION notify_people(p_roles text[], p_centres uuid[], p_kind text, p_title text, p_body text, p_href text, p_key text)
RETURNS TABLE (email text) LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH people AS (
    SELECT m.user_id, u.contact_email AS email FROM memberships m JOIN "user" u ON u.id = m.user_id
    WHERE m.org_id = app_org() AND m.deleted_at IS NULL AND NOT m.demo AND m.role = ANY (p_roles) AND m.user_id IS DISTINCT FROM app_user()
      AND (p_centres IS NULL OR m.role NOT IN ('centre_admin', 'centre_staff', 'zone_coordinator')
        OR (m.role IN ('centre_admin', 'centre_staff') AND m.centre_id = ANY (p_centres))
        OR (m.role = 'zone_coordinator' AND m.zone_id IN (SELECT zone_id FROM centres WHERE id = ANY (p_centres))))),
  ins AS (
    INSERT INTO notifications AS n (org_id, user_id, kind, title, body, href, group_key)
      SELECT app_org(), user_id, p_kind, p_title, p_body, p_href, p_key FROM people
    ON CONFLICT (org_id, user_id, group_key) WHERE read_at IS NULL
      DO UPDATE SET count = n.count + 1, title = excluded.title, body = excluded.body, href = excluded.href, created_at = now()
    RETURNING n.user_id, n.count)
  SELECT p.email FROM people p JOIN ins ON ins.user_id = p.user_id WHERE ins.count = 1 AND p.email IS NOT NULL $$;


-- totals on the super admin's list count real data only
CREATE OR REPLACE FUNCTION platform_organisations() RETURNS TABLE (id uuid, name text, slug text, primary_color text, roll_pattern text, phone text, area text, city text, state text, status text, created_at timestamptz, owner_name text, centres bigint, students bigint, logins bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.id, o.name, o.slug, o.primary_color, o.roll_pattern, o.phone, o.area, o.city, o.state, o.status, o.created_at,
    (SELECT u.name FROM memberships m JOIN "user" u ON u.id = m.user_id WHERE m.org_id = o.id AND m.role = 'owner' AND m.deleted_at IS NULL ORDER BY m.created_at LIMIT 1),
    (SELECT count(*) FROM centres c WHERE c.org_id = o.id AND NOT c.demo), (SELECT count(*) FROM registrations g JOIN championships h ON h.id = g.championship_id WHERE g.org_id = o.id AND g.deleted_at IS NULL AND NOT h.demo),
    (SELECT count(*) FROM memberships m WHERE m.org_id = o.id AND m.deleted_at IS NULL)
  FROM organisations o WHERE is_super_admin() ORDER BY o.created_at DESC $$;
