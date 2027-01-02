-- A whole company can be demo data: many demo centres, with centre and examiner logins that see nothing else and stop when demo data is hidden.
ALTER TABLE memberships DROP CONSTRAINT demo_examiner, ADD CONSTRAINT demo_login CHECK (NOT demo OR role <> 'owner');
DROP INDEX one_demo_centre;
-- the company itself is made up: what its organiser adds is demo data too, until it opens a real championship
ALTER TABLE organisations ADD COLUMN demo boolean NOT NULL DEFAULT false;
-- while demo data is shown, the super admin's list counts it too
CREATE OR REPLACE FUNCTION platform_organisations() RETURNS TABLE (id uuid, name text, slug text, primary_color text, roll_pattern text, phone text, area text, city text, state text, status text, created_at timestamptz, owner_name text, centres bigint, students bigint, logins bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.id, o.name, o.slug, o.primary_color, o.roll_pattern, o.phone, o.area, o.city, o.state, o.status, o.created_at,
    (SELECT u.name FROM memberships m JOIN "user" u ON u.id = m.user_id WHERE m.org_id = o.id AND m.role = 'owner' AND m.deleted_at IS NULL ORDER BY m.created_at LIMIT 1),
    (SELECT count(*) FROM centres c WHERE c.org_id = o.id AND (o.show_demo OR NOT c.demo)), (SELECT count(*) FROM registrations g JOIN championships h ON h.id = g.championship_id WHERE g.org_id = o.id AND g.deleted_at IS NULL AND (o.show_demo OR NOT h.demo)),
    (SELECT count(*) FROM memberships m WHERE m.org_id = o.id AND m.deleted_at IS NULL AND (o.show_demo OR NOT m.demo))
  FROM organisations o WHERE is_super_admin() ORDER BY o.created_at DESC $$;
